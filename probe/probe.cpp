// A client without the game: joins a game server with a token, rebuilds the view from the
// snapshots and reports its hash every 5 seconds, like the game client does.
//   probe <port> <token hex> <seconds>
#include <cstdio>
#include <cstdlib>
#include <vector>

#include "ClientConnection.h"
#include "FrameClock.h"
#include "UdpSocket.h"

using namespace NetAuthority;

int main(int argc, char** argv)
{
	if (argc != 4)
		return 2;
	const uint16_t port = static_cast<uint16_t>(std::atoi(argv[1]));
	const uint64_t token = std::strtoull(argv[2], nullptr, 16);
	const int seconds = std::atoi(argv[3]);
	UdpSocket socket;
	if (!socket.open(0))
		return 1;
	ClientConnection connection(makeAddress(127, 0, 0, 1, port), token, socket);
	FrameClock clock(30);
	std::vector<uint8_t> buffer(UdpSocket::MAX_DATAGRAM_SIZE);
	size_t datagrams = 0, bytes = 0, largest = 0;
	size_t eventKinds[32] = {};
	for (int frame = 1; frame <= seconds * 30; ++frame)
	{
		connection.update();
		NetAddress from;
		int size;
		while ((size = socket.receiveFrom(from, buffer.data(), buffer.size())) > 0)
		{
			++datagrams;
			bytes += static_cast<size_t>(size);
			largest = static_cast<size_t>(size) > largest ? static_cast<size_t>(size) : largest;
			connection.onDatagram(from, buffer.data(), static_cast<size_t>(size));
		}
		const std::vector<std::vector<uint8_t> > events = connection.takeEvents();
		for (size_t e = 0; e < events.size(); ++e)
			if (!events[e].empty() && events[e][0] < 32)
				++eventKinds[events[e][0]];
		const SnapshotReceiver& snapshots = connection.getSnapshots();
		if (frame % 150 == 0)
		{
			SyncReport report;
			report.snapshotSequence = snapshots.getLatestSequence();
			report.viewHash = hashView(snapshots.getView());
			report.viewSize = static_cast<uint32_t>(snapshots.getView().size());
			report.viewComplete = snapshots.isLatestComplete();
			connection.sendSyncReport(report);
			std::printf("%3d s: state %d, snapshot %u, view %zu objects, %s, %u of %u transfers whole, %zu datagrams, largest %zu bytes, %.0f KB/s\n",
				frame / 30, static_cast<int>(connection.getState()), snapshots.getLatestSequence(), snapshots.getView().size(),
				snapshots.isLatestComplete() ? "complete" : "incomplete", connection.getCompletedTransfers(), connection.getSnapshotTransfers(),
				datagrams, largest, static_cast<double>(bytes) / 1024.0 / 5.0);
			std::printf("       events by kind:");
			for (int k = 1; k < 32; ++k)
				if (eventKinds[k] != 0)
					std::printf(" %d:%zu", k, eventKinds[k]);
			std::printf("\n");
			std::fflush(stdout);
			datagrams = bytes = largest = 0;
		}
		clock.waitForNextFrame();
	}
	connection.disconnect();
	return 0;
}
