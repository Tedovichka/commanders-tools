// What the snapshots of protocol 13 carry: the view traces of the players of a game (testTrace in server.cfg)
// through one ViewSender each, with the acknowledgements a round trip late, and every snapshot taken apart
// into its header, ids, the masks and the values of each field, and by the kinds of the objects.
//   snapparts <round trip frames> <templates.txt> <trace>...      FPS (60) the frames a second of the trace, KINDS (15) how many kinds
// Build: g++ -std=c++17 -O2 -I<NetAuthority> snapparts.cpp <NetAuthority>/EntityState.cpp
//   <NetAuthority>/SnapshotCodec.cpp <NetAuthority>/ViewStream.cpp -o snapparts
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <fstream>
#include <map>
#include <memory>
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

// The fields in the order of the delta, with their values, as skipEntityDelta() reads them.
const struct { uint32_t field; int values; const char* name; } LAYOUT[] = {
	{ ENTITY_FIELD_MOTION, 6, "motion (track)" }, { ENTITY_FIELD_TEMPLATE, 1, "template" }, { ENTITY_FIELD_OWNER, 1, "owner" },
	{ ENTITY_FIELD_POSITION, 3, "position" }, { ENTITY_FIELD_ORIENTATION, 1, "orientation" }, { ENTITY_FIELD_TURRET, 1, "turret" },
	{ ENTITY_FIELD_HEALTH, 1, "health" }, { ENTITY_FIELD_VETERANCY, 1, "veterancy" }, { ENTITY_FIELD_MODEL_CONDITION, 2, "model condition" },
	{ ENTITY_FIELD_STATUS, 1, "status" }, { ENTITY_FIELD_CONSTRUCTION, 1, "construction" }, { ENTITY_FIELD_CONTAINER, 1, "container" },
	{ ENTITY_FIELD_TURRET_PITCH, 1, "turret pitch" }, { ENTITY_FIELD_TILT, 2, "tilt" }, { ENTITY_FIELD_SHOT, 1, "shot" },
	{ ENTITY_FIELD_SUPPLY, 1, "supply" }, { ENTITY_FIELD_VISION_SPIED, 1, "vision spied" }, { ENTITY_FIELD_SHROUD_RANGE, 1, "shroud range" } };
const int FIELDS = sizeof(LAYOUT) / sizeof(LAYOUT[0]);

struct Tally
{
	double header = 0, removalIds = 0, updateIds = 0, bases = 0, masks = 0;
	double fields[FIELDS] = {};
	double fieldCount[FIELDS] = {};
	double removals = 0, updates = 0, newcomers = 0, newcomerBytes = 0, snapshots = 0, bytes = 0;
	double modelAsPlaces = 0;   ///< OLD_MODEL_CONDITIONS: what the XORs read would take as the places of their bits
	std::map<uint32_t, double> kindBytes;
	std::map<uint32_t, double> kindUpdates;
	std::map<uint32_t, double> kindNewBytes;       ///< Of the updates of objects new to the client
	std::map<uint32_t, double> kindNew;
	std::map<uint32_t, std::vector<double> > kindFields;   ///< By kind: the bytes of each field, then ids, bases and masks
};

bool readVar(ByteReader& reader, uint64_t& value, double& bytes)
{
	const size_t before = reader.getPosition();
	if (!reader.readVarU64(value))
		return false;
	bytes += static_cast<double>(reader.getPosition() - before);
	return true;
}

/// Takes one snapshot apart; the view gives the kinds of the ids.
bool weigh(const std::vector<uint8_t>& snapshot, const EntityMap& view, const EntityMap& lastView, Tally& t)
{
	ByteReader reader(snapshot.data(), snapshot.size());
	uint64_t value;
	for (int i = 0; i < 4; ++i)
		if (!readVar(reader, value, t.header))
			return false;
	uint64_t removals;
	if (!readVar(reader, removals, t.header))
		return false;
	for (uint64_t i = 0; i < removals; ++i)
		if (!readVar(reader, value, t.removalIds))
			return false;
	uint64_t updates;
	if (!readVar(reader, updates, t.header))
		return false;
	EntityId id = 0;
	for (uint64_t i = 0; i < updates; ++i)
	{
		const size_t start = reader.getPosition();
		if (!readVar(reader, value, t.updateIds))
			return false;
		id += static_cast<EntityId>(value);
		uint64_t base;
		if (!readVar(reader, base, t.bases))
			return false;
		const size_t maskStart = reader.getPosition();
		uint64_t fields;
		if (!readVar(reader, fields, t.masks))
			return false;
		double fieldBytes[FIELDS] = {};
		for (int f = 0; f < FIELDS; ++f)
		{
			if ((fields & LAYOUT[f].field) == 0)
				continue;
			++t.fieldCount[f];
			// Model conditions: a mode, then the places of the changed bits or the XOR of the words (protocol 16).
			int values = LAYOUT[f].values;
			if (LAYOUT[f].field == ENTITY_FIELD_MODEL_CONDITION && std::getenv("OLD_MODEL_CONDITIONS") == nullptr)
			{
				double bytes = 0;
				if (!readVar(reader, value, bytes))
					return false;
				t.fields[f] += bytes;
				fieldBytes[f] += bytes;
				values = (value & 1) != 0 ? 2 : static_cast<int>(value / 2);
			}
			uint64_t words[2] = { 0, 0 };
			for (int v = 0; v < values; ++v)
			{
				double bytes = 0;
				if (!readVar(reader, value, bytes))
					return false;
				t.fields[f] += bytes;
				fieldBytes[f] += bytes;
				if (v < 2)
					words[v] = value;
			}
			if (LAYOUT[f].field == ENTITY_FIELD_MODEL_CONDITION && std::getenv("OLD_MODEL_CONDITIONS") != nullptr)
			{
				const auto size = [](uint64_t x) { double n = 1; for (; x >= 0x80; x >>= 7) ++n; return n; };
				const double count = static_cast<double>(__builtin_popcountll(words[0]) + __builtin_popcountll(words[1]));
				const double asPlaces = size(static_cast<uint64_t>(count) * 2) + count;
				const double asXor = 1 + size(words[0]) + size(words[1]);
				t.modelAsPlaces += asPlaces < asXor ? asPlaces : asXor;
			}
		}
		const double size = static_cast<double>(reader.getPosition() - start);
		EntityMap::const_iterator it = view.find(id);
		const uint32_t kind = it != view.end() ? it->second.templateId : 0;
		t.kindBytes[kind] += size;
		t.kindUpdates[kind] += 1;
		std::vector<double>& kf = t.kindFields[kind];
		kf.resize(FIELDS + 2);
		for (int f = 0; f < FIELDS; ++f)
			kf[f] += fieldBytes[f];
		kf[FIELDS] += static_cast<double>(maskStart - start);                    // id step and base
		kf[FIELDS + 1] += static_cast<double>(reader.getPosition() - maskStart) - [&] { double sum = 0; for (double b : fieldBytes) sum += b; return sum; }();
		if (lastView.find(id) == lastView.end())
		{
			++t.newcomers;
			t.newcomerBytes += size;
			t.kindNewBytes[kind] += size;
			t.kindNew[kind] += 1;
		}
	}
	t.removals += static_cast<double>(removals);
	t.updates += static_cast<double>(updates);
	t.snapshots += 1;
	t.bytes += static_cast<double>(snapshot.size());
	return reader.getPosition() == snapshot.size();
}

} // namespace

int main(int argc, char** argv)
{
	if (argc < 4)
	{
		std::fprintf(stderr, "snapparts <round trip frames> <templates.txt> <trace>...\n");
		return 1;
	}
	const uint32_t roundTrip = static_cast<uint32_t>(std::atoi(argv[1]));
	std::map<uint32_t, std::string> names;
	{
		std::ifstream in(argv[2]);
		uint32_t id;
		std::string name;
		while (in >> id >> name)
			names[id] = name;
	}
	Tally t;
	bool readable = true;
	size_t clients = 0;
	double seconds = 0;
	for (int a = 3; a < argc; ++a)
	{
		const std::vector<Frame> frames = readTrace(argv[a]);
		if (frames.size() < 2)
			continue;
		++clients;
		seconds += (frames.back().frame - frames.front().frame) / (std::getenv("FPS") ? std::atof(std::getenv("FPS")) : 60.0);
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
				readable = weigh(snapshot, fr.view, frames[n - 1].view, t) && readable;
			toClient.push_back(std::make_pair(fr.frame + roundTrip - roundTrip / 2, std::move(snapshot)));
		}
	}
	if (t.snapshots == 0)
		return 1;
	const double s = t.snapshots;
	std::printf("%zu clients, %.0f snapshots, %.0f bytes a snapshot, %.1f KB/s a client at the frames of the trace%s\n", clients, s, t.bytes / s,
		t.bytes / seconds / 1024.0, readable ? "" : ", SOME UNREADABLE");
	std::printf("a snapshot: %.1f removals, %.1f updates, of them %.1f new to the client (%.0f bytes)\n", t.removals / s, t.updates / s,
		t.newcomers / s, t.newcomerBytes / s);
	const auto line = [&t, s](const char* name, double bytes, double count)
	{
		std::printf("  %-18s %7.0f B %5.1f%%", name, bytes / s, 100.0 * bytes / t.bytes);
		if (count > 0)
			std::printf("  in %.0f objects, %.1f B each", count / s, bytes / count);
		std::printf("\n");
	};
	if (t.modelAsPlaces > 0)
		std::printf("model conditions as the places of their bits: %.0f B a snapshot instead of %.0f, the snapshot %.1f%% smaller\n",
			t.modelAsPlaces / s, t.fields[8] / s, 100.0 * (t.fields[8] - t.modelAsPlaces) / t.bytes);
	line("header", t.header, 0);
	line("removal ids", t.removalIds, t.removals);
	line("update ids", t.updateIds, t.updates);
	line("bases", t.bases, t.updates);
	line("field masks", t.masks, t.updates);
	std::vector<std::pair<double, int> > order;
	for (int f = 0; f < FIELDS; ++f)
		order.push_back(std::make_pair(t.fields[f], f));
	std::sort(order.rbegin(), order.rend());
	for (const std::pair<double, int>& o : order)
		if (o.first > 0)
			line(LAYOUT[o.second].name, o.first, t.fieldCount[o.second]);
	std::vector<std::pair<double, uint32_t> > kinds;
	for (const std::pair<const uint32_t, double>& k : t.kindBytes)
		kinds.push_back(std::make_pair(k.second, k.first));
	std::sort(kinds.rbegin(), kinds.rend());
	std::printf("by kind, bytes of the updates:\n");
	// CSV=<file>: every kind with its bytes a snapshot, by field, for sums by class.
	if (const char* csvPath = std::getenv("CSV"))
	{
		if (FILE* csv = std::fopen(csvPath, "w"))
		{
			std::fprintf(csv, "kind,bytes,updates,new_bytes");
			for (int f = 0; f < FIELDS; ++f)
				std::fprintf(csv, ",%s", LAYOUT[f].name);
			std::fprintf(csv, ",id+base,mask\n");
			for (const std::pair<double, uint32_t>& k : kinds)
			{
				const std::string name = names.count(k.second) ? names[k.second] : std::to_string(k.second);
				std::fprintf(csv, "%s,%.3f,%.3f,%.3f", name.c_str(), k.first / s, t.kindUpdates[k.second] / s, t.kindNewBytes[k.second] / s);
				const std::vector<double>& kf = t.kindFields[k.second];
				for (int f = 0; f < FIELDS + 2; ++f)
					std::fprintf(csv, ",%.3f", f < static_cast<int>(kf.size()) ? kf[f] / s : 0.0);
				std::fprintf(csv, "\n");
			}
			std::fclose(csv);
		}
	}
	const size_t topKinds = std::getenv("KINDS") ? static_cast<size_t>(std::atoi(std::getenv("KINDS"))) : 15;
	for (size_t k = 0; k < kinds.size() && k < topKinds; ++k)
	{
		const uint32_t kind = kinds[k].second;
		const std::string name = names.count(kind) ? names[kind] : std::to_string(kind);
		std::printf("  %-34s %7.0f B %5.1f%%  in %.1f objects, %.1f B each; new %.1f%% of its bytes;", name.c_str(), kinds[k].first / s,
			100.0 * kinds[k].first / t.bytes, t.kindUpdates[kind] / s, kinds[k].first / t.kindUpdates[kind],
			100.0 * t.kindNewBytes[kind] / kinds[k].first);
		// Its bytes by field, the largest first, with the id steps and bases, and the masks.
		const std::vector<double>& kf = t.kindFields[kind];
		std::vector<std::pair<double, int> > parts;
		for (int f = 0; f < FIELDS + 2; ++f)
			if (f < static_cast<int>(kf.size()) && kf[f] > 0)
				parts.push_back(std::make_pair(kf[f], f));
		std::sort(parts.rbegin(), parts.rend());
		for (size_t p = 0; p < parts.size() && p < 5; ++p)
			std::printf(" %s %.0f%%", parts[p].second < FIELDS ? LAYOUT[parts[p].second].name : parts[p].second == FIELDS ? "id+base" : "mask",
				100.0 * parts[p].first / kinds[k].first);
		std::printf("\n");
	}
	return 0;
}
