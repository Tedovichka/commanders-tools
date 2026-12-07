// The snapshots that the view traces of the players of a game (testTrace in server.cfg) give through one ViewSender
// each, with the acknowledgements a round trip late, written out for the measurement of compressors:
//   snapdump <round trip frames> <frames a second> <template id to leave out, or 0> <out file> <trace>...
// The out file has each snapshot as a 4 byte little endian length, a byte of the player, and the bytes.
// Build: g++ -std=c++17 -O2 -I<NetAuthority> snapdump.cpp <NetAuthority>/EntityState.cpp
//   <NetAuthority>/SnapshotCodec.cpp <NetAuthority>/ViewStream.cpp -o snapdump
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <string>
#include <vector>

#include "SnapshotCodec.h"
#include "ViewStream.h"

using namespace NetAuthority;

namespace
{

struct Frame
{
	uint32_t frame;
	EntityMap view;
};

std::vector<Frame> readTrace(const char* path, uint32_t without)
{
	std::vector<Frame> frames;
	FILE* f = std::fopen(path, "rb");
	if (!f)
		return frames;
	SnapshotReceiver receiver(4);
	std::vector<uint8_t> data;
	uint8_t header[4];
	while (std::fread(header, 1, 4, f) == 4)
	{
		const uint32_t size = header[0] | header[1] << 8 | header[2] << 16 | uint32_t(header[3]) << 24;
		data.resize(size);
		if (std::fread(data.data(), 1, size, f) != size || receiver.receive(data.data(), size) != SnapshotReceiver::RESULT_APPLIED)
			break;
		Frame fr = { receiver.getLatestFrame(), EntityMap() };
		for (const EntityMap::value_type& e : receiver.getView())
			if (without == 0 || e.second.templateId != without)
				fr.view.pushBack(e.first, e.second);
		frames.push_back(std::move(fr));
	}
	std::fclose(f);
	return frames;
}

} // namespace

int main(int argc, char** argv)
{
	if (argc < 6)
	{
		std::fprintf(stderr, "snapdump <round trip frames> <frames a second> <template id to leave out, or 0> <out file> <trace>...\n");
		return 1;
	}
	const uint32_t roundTrip = static_cast<uint32_t>(std::atoi(argv[1]));
	const double fps = std::atof(argv[2]);
	const uint32_t without = static_cast<uint32_t>(std::strtoul(argv[3], nullptr, 10));
	FILE* out = std::fopen(argv[4], "wb");
	if (!out)
		return 1;
	double bytes = 0, snapshots = 0, seconds = 0, objects = 0;
	bool exact = true;
	for (int a = 5; a < argc; ++a)
	{
		const std::vector<Frame> frames = readTrace(argv[a], without);
		if (frames.size() < 2)
			continue;
		seconds += (frames.back().frame - frames.front().frame) / fps;
		ViewSender sender;
		ViewReceiver receiver;
		std::deque<std::pair<uint32_t, std::vector<uint8_t> > > toClient;
		std::deque<std::pair<uint32_t, uint64_t> > acks;
		for (size_t n = 0; n < frames.size(); ++n)
		{
			const Frame& fr = frames[n];
			while (!toClient.empty() && toClient.front().first <= fr.frame)
			{
				receiver.receive(toClient.front().second.data(), toClient.front().second.size());
				toClient.pop_front();
				acks.push_back(std::make_pair(fr.frame + roundTrip / 2, static_cast<uint64_t>(receiver.getAcknowledgedSequence())
					| static_cast<uint64_t>(receiver.getReceivedBefore()) << 32));
			}
			while (!acks.empty() && acks.front().first <= fr.frame)
			{
				sender.acknowledge(static_cast<uint32_t>(acks.front().second), static_cast<uint32_t>(acks.front().second >> 32), 0);
				acks.pop_front();
			}
			std::vector<uint8_t> snapshot = sender.buildSnapshot(fr.frame, fr.view);
			// The first snapshot carries the whole view, which says nothing of a battle.
			if (n > 0)
			{
				const uint32_t size = static_cast<uint32_t>(snapshot.size());
				const uint8_t header[5] = { static_cast<uint8_t>(size), static_cast<uint8_t>(size >> 8), static_cast<uint8_t>(size >> 16),
					static_cast<uint8_t>(size >> 24), static_cast<uint8_t>(a - 5) };
				std::fwrite(header, 1, sizeof(header), out);
				std::fwrite(snapshot.data(), 1, size, out);
				bytes += size;
				snapshots += 1;
				objects += static_cast<double>(fr.view.size());
			}
			toClient.push_back(std::make_pair(fr.frame + roundTrip - roundTrip / 2, std::move(snapshot)));
		}
		exact = exact && receiver.getView() == frames.back().view;
	}
	std::fclose(out);
	if (snapshots == 0)
		return 1;
	std::printf("%.0f snapshots, %.0f bytes a snapshot, %.1f KB/s a client, %.0f objects in a view%s\n", snapshots, bytes / snapshots,
		bytes / seconds / 1024.0 / (argc - 5), objects / snapshots, exact ? "" : ", A VIEW ENDED OTHER THAN THE SERVER'S");
	return 0;
}
