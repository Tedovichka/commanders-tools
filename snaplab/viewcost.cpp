// The CPU cost of the snapshots of the clients of a game: the view traces of its players (testTrace in
// server.cfg) played through one ViewSender each (protocol 13) and, for comparison, the sender of
// protocol 12, with the acknowledgements a round trip late. Prints the milliseconds of a snapshot frame for
// all clients together, as the server spends them on one thread, and the bytes.
//   viewcost <round trip frames> <trace>...
// Build: g++ -std=c++17 -O2 -I<NetAuthority> -Iprotocol12 viewcost.cpp protocol12/SnapshotCodec12.cpp
//   <NetAuthority>/EntityState.cpp <NetAuthority>/SnapshotCodec.cpp <NetAuthority>/ViewStream.cpp -o viewcost
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <memory>
#include <vector>

#include "SnapshotCodec.h"
#include "ViewStream.h"
#include "SnapshotCodec12.h"

using namespace NetAuthority;

namespace
{

struct Frame
{
	uint32_t frame;
	EntityMap view;
};

std::vector<Frame> readTrace(const char* path)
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
		frames.push_back({ receiver.getLatestFrame(), receiver.getView() });
	}
	std::fclose(f);
	return frames;
}

double now()
{
	return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

} // namespace

int main(int argc, char** argv)
{
	if (argc < 3)
	{
		std::fprintf(stderr, "viewcost <round trip frames> <trace>...\n");
		return 1;
	}
	const uint32_t roundTrip = static_cast<uint32_t>(std::atoi(argv[1]));
	std::vector<std::vector<Frame> > traces;
	size_t frames = SIZE_MAX;
	for (int i = 2; i < argc; ++i)
	{
		traces.push_back(readTrace(argv[i]));
		frames = std::min(frames, traces.back().size());
	}
	const size_t clients = traces.size();
	std::printf("%zu clients, %zu snapshot frames, round trip %u frames\n", clients, frames, roundTrip);

	struct Client
	{
		ViewSender sender;
		ViewReceiver receiver;
		Protocol12::SnapshotSender old;
		std::deque<std::pair<uint32_t, std::vector<uint8_t> > > toClient;
		std::deque<std::pair<uint32_t, uint64_t> > acks;
		std::deque<std::pair<uint32_t, uint32_t> > oldAcks;
		Client() : old(64, 0) {}
	};
	std::vector<std::unique_ptr<Client> > c(clients);
	for (size_t i = 0; i < clients; ++i)
		c[i].reset(new Client());

	double build = 0, acknowledge = 0, oldBuild = 0, bytes = 0, oldBytes = 0, objects = 0;
	for (size_t n = 0; n < frames; ++n)
	{
		for (size_t i = 0; i < clients; ++i)
		{
			Client& k = *c[i];
			const Frame& fr = traces[i][n];
			// The client gets what half a round trip ago went out, and acknowledges it.
			while (!k.toClient.empty() && k.toClient.front().first <= fr.frame)
			{
				k.receiver.receive(k.toClient.front().second.data(), k.toClient.front().second.size());
				k.toClient.pop_front();
				k.acks.push_back(std::make_pair(fr.frame + roundTrip / 2, static_cast<uint64_t>(k.receiver.getAcknowledgedSequence())
					| static_cast<uint64_t>(k.receiver.getReceivedBefore()) << 32));
			}
			double t = now();
			while (!k.acks.empty() && k.acks.front().first <= fr.frame)
			{
				k.sender.acknowledge(static_cast<uint32_t>(k.acks.front().second), static_cast<uint32_t>(k.acks.front().second >> 32), 0);
				k.acks.pop_front();
			}
			acknowledge += now() - t;
			t = now();
			std::vector<uint8_t> snapshot = k.sender.buildSnapshot(fr.frame, fr.view);
			build += now() - t;
			bytes += snapshot.size();
			objects += fr.view.size();
			k.toClient.push_back(std::make_pair(fr.frame + roundTrip - roundTrip / 2, std::move(snapshot)));

			while (!k.oldAcks.empty() && k.oldAcks.front().first <= fr.frame)
			{
				k.old.acknowledge(k.oldAcks.front().second);
				k.oldAcks.pop_front();
			}
			t = now();
			const std::vector<uint8_t> old = k.old.buildSnapshot(fr.frame, fr.view);
			oldBuild += now() - t;
			oldBytes += old.size();
			k.oldAcks.push_back(std::make_pair(fr.frame + roundTrip, k.old.getNewestSequence()));
		}
	}
	bool exact = true;
	for (size_t i = 0; i < clients; ++i)
	{
		Client& k = *c[i];
		for (uint32_t extra = 1; extra <= 60; ++extra)
		{
			const std::vector<uint8_t> s = k.sender.buildSnapshot(traces[i][frames - 1].frame + extra, traces[i][frames - 1].view);
			k.receiver.receive(s.data(), s.size());
			k.sender.acknowledge(k.receiver.getAcknowledgedSequence(), k.receiver.getReceivedBefore(), k.receiver.getPartial());
		}
		exact = exact && k.receiver.getView() == traces[i][frames - 1].view;
	}
	std::printf("objects in a view %.0f; a snapshot frame of all clients: protocol 13 build %.3f ms + acknowledgements %.3f ms, %.0f bytes a client; protocol 12 build %.3f ms, %.0f bytes a client; %s\n",
		objects / frames / clients, build / frames, acknowledge / frames, bytes / frames / clients, oldBuild / frames, oldBytes / frames / clients,
		exact ? "every client ends exact" : "A CLIENT DIFFERS");
	return 0;
}
