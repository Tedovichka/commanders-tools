// The time and the size of BodyCompressor on the dumps of snapdump, at levels of zlib, and that BodyDecompressor
// gives every snapshot back:
//   deflatelab <dump> <level>[,<window bits>,<memory level>]...
// Build: g++ -std=c++17 -O2 -I<NetAuthority> -I<zlib> -DZ_PREFIX deflatelab.cpp <NetAuthority>/PacketCompression.cpp <zlib>/*.o
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <vector>

#include "PacketCompression.h"

using namespace NetAuthority;

int main(int argc, char** argv)
{
	if (argc < 3)
		return 1;
	FILE* f = std::fopen(argv[1], "rb");
	if (!f)
		return 1;
	std::vector<std::vector<uint8_t> > snapshots;
	uint8_t header[5];
	while (std::fread(header, 1, 5, f) == 5)
	{
		const uint32_t size = header[0] | header[1] << 8 | header[2] << 16 | uint32_t(header[3]) << 24;
		snapshots.emplace_back(size);
		if (std::fread(snapshots.back().data(), 1, size, f) != size)
			return 1;
	}
	std::fclose(f);
	double raw = 0;
	for (const std::vector<uint8_t>& s : snapshots)
		raw += static_cast<double>(s.size());
	std::printf("%zu snapshots, %.0f bytes on average\n", snapshots.size(), raw / snapshots.size());
	for (int a = 2; a < argc; ++a)
	{
		int level = 6, window = 15, memory = 8;
		std::sscanf(argv[a], "%d,%d,%d", &level, &window, &memory);
		BodyCompressor compressor(level, window, memory);
		BodyDecompressor decompressor;
		std::vector<std::vector<uint8_t> > coded(snapshots.size());
		const auto t0 = std::chrono::steady_clock::now();
		for (size_t i = 0; i < snapshots.size(); ++i)
			compressor.encode(snapshots[i].data(), snapshots[i].size(), coded[i]);
		const auto t1 = std::chrono::steady_clock::now();
		double bytes = 0;
		size_t wrong = 0;
		std::vector<uint8_t> back;
		for (size_t i = 0; i < snapshots.size(); ++i)
		{
			bytes += static_cast<double>(coded[i].size());
			if (!decompressor.decode(coded[i].data(), coded[i].size(), 1 << 20, back) || back != snapshots[i])
				++wrong;
		}
		const auto t2 = std::chrono::steady_clock::now();
		const double c = std::chrono::duration<double, std::micro>(t1 - t0).count() / snapshots.size();
		const double d = std::chrono::duration<double, std::micro>(t2 - t1).count() / snapshots.size();
		std::printf("level %d, window %d, memory %d: %.0f bytes, x%.3f, deflate %.1f us and inflate %.1f us a snapshot (%.1f and %.1f MB/s of snapshots)%s\n", level, window, memory,
			bytes / snapshots.size(), raw / bytes, c, d, raw / snapshots.size() / c, raw / snapshots.size() / d, wrong ? ", SOME WRONG" : "");
		if (wrong)
			std::printf("  %zu wrong\n", wrong);
	}
	return 0;
}
