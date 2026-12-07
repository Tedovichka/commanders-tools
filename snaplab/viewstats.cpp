// What the view traces of a game (testTrace) hold beside the bytes of snapshots:
// - the objects of a kind alive in the views of all players together, per second of the trace;
// - the model condition bits that change on all other objects, and how often, the bits named by a file of
//   "<bit> <name>" lines (the order of ModelConditionFlagType).
//   viewstats <frames a second> <template id> <names file> <trace>...
// Build: g++ -std=c++17 -O2 -I<NetAuthority> viewstats.cpp <NetAuthority>/EntityState.cpp <NetAuthority>/SnapshotCodec.cpp -o viewstats
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "SnapshotCodec.h"

using namespace NetAuthority;

int main(int argc, char** argv)
{
	if (argc < 5)
	{
		std::fprintf(stderr, "viewstats <frames a second> <template id> <names file> <trace>...\n");
		return 1;
	}
	const double fps = std::atof(argv[1]);
	const uint32_t kind = static_cast<uint32_t>(std::strtoul(argv[2], nullptr, 10));
	std::map<int, std::string> names;
	{
		std::ifstream in(argv[3]);
		int bit;
		std::string name;
		while (in >> bit >> name)
			names[bit] = name;
	}
	// By frame: the ids of the kind and of all objects in any view.
	std::map<uint32_t, std::set<EntityId> > ofKind, all;
	std::vector<double> flips(128, 0.0);
	double changes = 0, onlyModel = 0, updates = 0, frames = 0;
	for (int a = 4; a < argc; ++a)
	{
		FILE* f = std::fopen(argv[a], "rb");
		if (!f)
			continue;
		SnapshotReceiver receiver(4);
		EntityMap last;
		std::vector<uint8_t> data;
		uint8_t header[4];
		while (std::fread(header, 1, 4, f) == 4)
		{
			const uint32_t size = header[0] | header[1] << 8 | header[2] << 16 | uint32_t(header[3]) << 24;
			data.resize(size);
			if (std::fread(data.data(), 1, size, f) != size || receiver.receive(data.data(), size) != SnapshotReceiver::RESULT_APPLIED)
				break;
			const uint32_t frame = receiver.getLatestFrame();
			const EntityMap& view = receiver.getView();
			std::set<EntityId>& k = ofKind[frame];
			std::set<EntityId>& everything = all[frame];
			for (const EntityMap::value_type& e : view)
			{
				everything.insert(e.first);
				if (e.second.templateId == kind)
				{
					k.insert(e.first);
					continue;
				}
				const EntityMap::const_iterator before = last.find(e.first);
				if (before == last.end() || before->second == e.second)
					continue;
				++updates;
				const uint64_t x[2] = { before->second.modelCondition[0] ^ e.second.modelCondition[0], before->second.modelCondition[1] ^ e.second.modelCondition[1] };
				if (x[0] == 0 && x[1] == 0)
					continue;
				++changes;
				EntityState other = before->second;
				other.modelCondition[0] = e.second.modelCondition[0];
				other.modelCondition[1] = e.second.modelCondition[1];
				if (other == e.second)
					++onlyModel;
				for (int b = 0; b < 128; ++b)
					if ((x[b / 64] >> (b % 64)) & 1)
						flips[b] += 1;
			}
			last = view;
			frames += 1;
		}
		std::fclose(f);
	}
	if (ofKind.empty())
		return 1;
	std::printf("the kind %u in all views together, by second of the trace (and all objects):\n", kind);
	double sumKind = 0, sumAll = 0, n = 0, peak = 0;
	uint32_t second = ofKind.begin()->first;
	double secKind = 0, secAll = 0, secN = 0;
	for (const auto& entry : ofKind)
	{
		const double count = static_cast<double>(entry.second.size());
		sumKind += count;
		sumAll += static_cast<double>(all[entry.first].size());
		n += 1;
		peak = std::max(peak, count);
		secKind += count;
		secAll += static_cast<double>(all[entry.first].size());
		secN += 1;
		if (entry.first - second >= 20 * fps)
		{
			std::printf("  %5.0f s: %4.0f of %5.0f\n", (entry.first - ofKind.begin()->first) / fps, secKind / secN, secAll / secN);
			second = entry.first;
			secKind = secAll = secN = 0;
		}
	}
	std::printf("on average %.0f alive of %.0f objects in the views (%.1f%%), %.0f at most\n", sumKind / n, sumAll / n, 100.0 * sumKind / sumAll, peak);
	std::printf("model conditions of the other objects: changed in %.1f%% of their changes a frame, %.1f%% of those changed only them\n",
		100.0 * changes / updates, 100.0 * onlyModel / changes);
	std::vector<std::pair<double, int> > order;
	for (int b = 0; b < 128; ++b)
		if (flips[b] > 0)
			order.push_back(std::make_pair(flips[b], b));
	std::sort(order.rbegin(), order.rend());
	double total = 0;
	for (const auto& o : order)
		total += o.first;
	for (size_t i = 0; i < order.size() && i < 20; ++i)
		std::printf("  bit %3d %-28s %5.1f%% of the flips, %.1f a frame of a view\n", order[i].second,
			names.count(order[i].second) ? names[order[i].second].c_str() : "?", 100.0 * order[i].first / total, order[i].first / frames);
	return 0;
}
