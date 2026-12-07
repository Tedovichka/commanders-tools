// Snapshot lab: plays the view traces of a test game (testTrace in server.cfg) through the snapshot
// encoders as a client with a given round trip would get them, and weighs what the snapshots carry:
// protocol 12 (delta against the acknowledged view, a copy in protocol12/), protocol 13 (ViewStream.h)
// and estimates of other schemes.
//   lab <trace> [owner player]          STREAM_ONLY=1 for protocol 12 and 13 only
// Build: clang++ -std=c++17 -O2 -I<NetAuthority> -I. lab.cpp protocol12/SnapshotCodec12.cpp
//   <NetAuthority>/EntityState.cpp <NetAuthority>/SnapshotCodec.cpp <NetAuthority>/ViewStream.cpp -lz -o lab
#include <cmath>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <deque>
#include <algorithm>
#include <map>
#include <string>
#include <vector>
#ifndef LAB_NO_ZLIB
#include <zlib.h>
#endif

#include "SnapshotCodec.h"
#include "ViewStream.h"
#include "MotionTracker.h"
#include "protocol12/SnapshotCodec12.h"

using namespace NetAuthority;

namespace
{

size_t varU(uint64_t v)
{
	size_t n = 1;
	while (v >= 0x80) { v >>= 7; ++n; }
	return n;
}
size_t varS(int64_t v) { return varU(static_cast<uint64_t>((v << 1) ^ (v >> 63))); }
int64_t angleDelta(uint16_t from, uint16_t to) { return static_cast<int16_t>(static_cast<uint16_t>(to - from)); }

enum Part { P_HEADER, P_IDS, P_MASK, P_POSITION, P_ANGLES, P_HEALTH, P_MODEL, P_STATUS, P_CREATED, P_REMOVED, P_OTHER, P_COUNT };
const char* PART_NAMES[P_COUNT] = { "header", "ids", "field masks", "position", "angles", "health", "model flags", "status", "created (whole)", "removed", "other" };

/// The bytes writeEntityDelta() writes, by part.
void weigh(const EntityState& b, const EntityState& s, double* parts)
{
	const uint32_t f = getChangedFields(b, s);
	parts[P_MASK] += varU(f);
	if (f & ENTITY_FIELD_TEMPLATE) parts[P_OTHER] += varU(s.templateId);
	if (f & ENTITY_FIELD_OWNER) parts[P_OTHER] += varS(int64_t(s.owner) - b.owner);
	if (f & ENTITY_FIELD_POSITION)
		parts[P_POSITION] += varS(int64_t(s.x) - b.x) + varS(int64_t(s.y) - b.y) + varS(int64_t(s.z) - b.z);
	if (f & ENTITY_FIELD_ORIENTATION) parts[P_ANGLES] += varS(angleDelta(b.orientation, s.orientation));
	if (f & ENTITY_FIELD_TURRET) parts[P_ANGLES] += varS(angleDelta(b.turretAngle, s.turretAngle));
	if (f & ENTITY_FIELD_HEALTH) parts[P_HEALTH] += varS(int64_t(s.health) - b.health);
	if (f & ENTITY_FIELD_VETERANCY) parts[P_OTHER] += varS(int64_t(s.veterancy) - b.veterancy);
	if (f & ENTITY_FIELD_MODEL_CONDITION)
		parts[P_MODEL] += varU(b.modelCondition[0] ^ s.modelCondition[0]) + varU(b.modelCondition[1] ^ s.modelCondition[1]);
	if (f & ENTITY_FIELD_STATUS) parts[P_STATUS] += varU(b.publicStatus ^ s.publicStatus);
	if (f & ENTITY_FIELD_CONSTRUCTION) parts[P_OTHER] += varS(int64_t(s.construction) - b.construction);
	if (f & ENTITY_FIELD_CONTAINER) parts[P_OTHER] += varU(s.container);
	if (f & ENTITY_FIELD_TURRET_PITCH) parts[P_ANGLES] += varS(angleDelta(b.turretPitch, s.turretPitch));
	if (f & ENTITY_FIELD_TILT) parts[P_ANGLES] += varS(angleDelta(b.pitch, s.pitch)) + varS(angleDelta(b.roll, s.roll));
	if (f & ENTITY_FIELD_SHOT) parts[P_OTHER] += varU(s.shot);
	if (f & ENTITY_FIELD_SUPPLY) parts[P_OTHER] += varS(int64_t(s.supply) - int64_t(b.supply));
	if (f & ENTITY_FIELD_VISION_SPIED) parts[P_OTHER] += varU(s.visionSpiedBy);
	if (f & ENTITY_FIELD_SHROUD_RANGE) parts[P_OTHER] += varU(s.shroudRange);
}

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
		if (std::fread(data.data(), 1, size, f) != size)
			break;
		if (receiver.receive(data.data(), size) != SnapshotReceiver::RESULT_APPLIED)
		{
			std::fprintf(stderr, "a record does not apply\n");
			break;
		}
		frames.push_back({ receiver.getLatestFrame(), receiver.getView() });
	}
	std::fclose(f);
	return frames;
}

size_t deflated(const std::vector<uint8_t>& in, int level)
{
#ifdef LAB_NO_ZLIB
	(void)level;
	return in.size();
#else
	uLongf size = compressBound(in.size());
	std::vector<uint8_t> out(size);
	z_stream z;
	std::memset(&z, 0, sizeof(z));
	deflateInit2(&z, level, Z_DEFLATED, -15, 8, Z_DEFAULT_STRATEGY);
	z.next_in = const_cast<Bytef*>(in.data());
	z.avail_in = static_cast<uInt>(in.size());
	z.next_out = out.data();
	z.avail_out = static_cast<uInt>(out.size());
	deflate(&z, Z_FINISH);
	const size_t n = z.total_out;
	deflateEnd(&z);
	return n;
#endif
}

/// A change of the views before they are encoded, for what other encodings would send.
typedef void (*Transform)(const std::vector<Frame>& in, std::vector<Frame>& out, int owner);

struct Result
{
	double snapshots = 0, bytes = 0, deflate1 = 0, deflate6 = 0, objects = 0, entities = 0, repeatOnly = 0, repeatBytes = 0;
	double parts[P_COUNT] = {};
};

Result run(const std::vector<Frame>& frames, uint32_t roundTrip)
{
	Result r;
	Protocol12::SnapshotSender sender(64, 0);
	std::deque<std::pair<uint32_t, uint64_t> > acks; // sequence, frame it arrives
	const EntityMap* previousSent = nullptr;
	EntityMap previous;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		const Frame& fr = frames[i];
		while (!acks.empty() && acks.front().second <= fr.frame)
		{
			sender.acknowledge(acks.front().first);
			acks.pop_front();
		}
		// What the snapshot carries: the differences to the acknowledged view.
		const uint32_t acked = sender.getLastAcknowledged();
		const EntityMap* baseline = acked != 0 ? sender.getSentView(acked) : nullptr;
		static const EntityMap empty;
		const EntityMap& base = baseline ? *baseline : empty;
		const EntityState none;
		EntityMap::const_iterator o = base.begin(), n = fr.view.begin();
		while (o != base.end() || n != fr.view.end())
		{
			if (n == fr.view.end() || (o != base.end() && o->first < n->first))
			{
				r.parts[P_REMOVED] += 2;
				++o;
			}
			else if (o == base.end() || n->first < o->first)
			{
				double parts[P_COUNT] = {};
				weigh(none, n->second, parts);
				for (int p = 0; p < P_COUNT; ++p)
					r.parts[P_CREATED] += parts[p];
				r.parts[P_IDS] += 2;
				++n;
			}
			else
			{
				if (o->second != n->second)
				{
					weigh(o->second, n->second, r.parts);
					r.parts[P_IDS] += 1.3;
					++r.entities;
					// Unchanged since the snapshot before, only carried again for want of an acknowledgement.
					EntityMap::const_iterator p = previous.find(n->first);
					if (p != previous.end() && p->second == n->second)
					{
						++r.repeatOnly;
						double parts[P_COUNT] = {};
						weigh(o->second, n->second, parts);
						for (int q = 0; q < P_COUNT; ++q)
							r.repeatBytes += parts[q];
					}
				}
				++o;
				++n;
			}
		}
		r.parts[P_HEADER] += 12;
		const std::vector<uint8_t> snapshot = sender.buildSnapshot(fr.frame, fr.view);
		acks.push_back(std::make_pair(sender.getNewestSequence(), fr.frame + roundTrip));
		r.bytes += snapshot.size();
		r.deflate1 += deflated(snapshot, 1);
		r.deflate6 += deflated(snapshot, 6);
		r.objects += fr.view.size();
		++r.snapshots;
		previous = fr.view;
		(void)previousSent;
	}
	return r;
}

void print(const char* name, const Result& r, double snapshotsPerSecond)
{
	const double perSnapshot = r.bytes / r.snapshots;
	std::printf("%-34s %6.0f objects, %7.0f B/snapshot, %6.1f KB/s; deflate-1 %5.1f KB/s (x%.2f), deflate-6 %5.1f KB/s; %5.0f changed entities, %4.1f%% of them only repeats (%4.1f%% of the bytes)\n",
		name, r.objects / r.snapshots, perSnapshot, perSnapshot * snapshotsPerSecond / 1024, r.deflate1 / r.snapshots * snapshotsPerSecond / 1024,
		r.bytes / r.deflate1, r.deflate6 / r.snapshots * snapshotsPerSecond / 1024, r.entities / r.snapshots,
		100 * r.repeatOnly / (r.entities > 0 ? r.entities : 1), 100 * r.repeatBytes / r.bytes);
}

void printParts(const Result& r)
{
	double total = 0;
	for (int p = 0; p < P_COUNT; ++p)
		total += r.parts[p];
	std::printf("    parts:");
	for (int p = 0; p < P_COUNT; ++p)
		std::printf(" %s %.0f%%%s", PART_NAMES[p], 100 * r.parts[p] / total, p + 1 < P_COUNT ? "," : "\n");
}

// ---- Variants: what other encodings would leave in the views --------------------------------------

/// Positions in quarter world units instead of eighths, angles in 1024 steps instead of 65536.
void coarser(const std::vector<Frame>& in, std::vector<Frame>& out, int)
{
	out = in;
	for (Frame& f : out)
		for (EntityMap::iterator it = f.view.begin(); it != f.view.end(); ++it)
		{
			EntityState& s = it->second;
			s.x >>= 1; s.y >>= 1; s.z >>= 1;
			s.orientation &= 0xFFC0; s.turretAngle &= 0xFFC0; s.turretPitch &= 0xFFC0; s.pitch &= 0xFFC0; s.roll &= 0xFFC0;
		}
}

/// What lies far from where the player looks gets a new state only every fourth snapshot. The camera is
/// the middle of the player's units that move, the screen some 900 by 550 world units around it.
int s_owner = -1;
void offScreenSlower(const std::vector<Frame>& in, std::vector<Frame>& out, int owner)
{
	out = in;
	std::map<EntityId, EntityState> shown;
	for (size_t i = 0; i < out.size(); ++i)
	{
		Frame& f = out[i];
		double cx = 0, cy = 0, n = 0;
		const EntityMap* before = i > 0 ? &in[i - 1].view : nullptr;
		for (EntityMap::const_iterator it = in[i].view.begin(); it != in[i].view.end(); ++it)
		{
			if (it->second.owner != owner || before == nullptr)
				continue;
			EntityMap::const_iterator b = before->find(it->first);
			if (b != before->end() && (b->second.x != it->second.x || b->second.y != it->second.y))
			{
				cx += it->second.x; cy += it->second.y; ++n;
			}
		}
		if (n > 0) { cx /= n; cy /= n; }
		const double halfW = 450 * POSITION_STEPS_PER_UNIT, halfH = 275 * POSITION_STEPS_PER_UNIT;
		for (EntityMap::iterator it = f.view.begin(); it != f.view.end(); ++it)
		{
			const bool onScreen = n > 0 && std::fabs(it->second.x - cx) < halfW && std::fabs(it->second.y - cy) < halfH;
			std::map<EntityId, EntityState>::iterator s = shown.find(it->first);
			const bool due = i % 4 == static_cast<size_t>(it->first % 4);
			// Created, gone, owner, container and kind go out at once; the rest waits for its turn.
			if (onScreen || due || s == shown.end() || s->second.owner != it->second.owner || s->second.container != it->second.container
				|| s->second.templateId != it->second.templateId)
				shown[it->first] = it->second;
			else
				it->second = s->second;
		}
	}
}

/// The other scheme: the server keeps what the client has of each object (it learns of lost packets and
/// sends their fields again), sends only fields that changed since it last sent them, and movement as a
/// velocity: the client moves the object on, and a new position goes only when it strays from the line
/// by more than tolerance steps. Velocity counts steps per frame in sixteenths. Lost packets are left out.
struct Known
{
	EntityState state;
	int64_t vx = 0, vy = 0, vz = 0;
	uint32_t t0 = 0;
};

int64_t predict(int64_t p0, int64_t v, uint32_t t0, uint32_t frame) { return p0 + v * static_cast<int64_t>(frame - t0) / 16; }

Result dirtyFields(const std::vector<Frame>& frames, int64_t tolerance, bool velocity)
{
	Result r;
	std::map<EntityId, Known> known;
	const EntityMap* before = nullptr;
	uint32_t beforeFrame = 0;
	const EntityState none;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		const Frame& fr = frames[i];
		double bytes = 12;
		r.parts[P_HEADER] += 12;
		for (std::map<EntityId, Known>::iterator k = known.begin(); k != known.end();)
		{
			if (fr.view.count(k->first) == 0)
			{
				bytes += 2;
				r.parts[P_REMOVED] += 2;
				k = known.erase(k);
			}
			else
				++k;
		}
		for (EntityMap::const_iterator it = fr.view.begin(); it != fr.view.end(); ++it)
		{
			const EntityState& s = it->second;
			int64_t vx = 0, vy = 0, vz = 0;
			if (velocity && before != nullptr)
			{
				EntityMap::const_iterator b = before->find(it->first);
				if (b != before->end() && b->second.templateId == s.templateId)
				{
					const int64_t dt = fr.frame - beforeFrame;
					vx = (int64_t(s.x) - b->second.x) * 16 / dt;
					vy = (int64_t(s.y) - b->second.y) * 16 / dt;
					vz = (int64_t(s.z) - b->second.z) * 16 / dt;
				}
			}
			std::map<EntityId, Known>::iterator k = known.find(it->first);
			if (k == known.end())
			{
				double parts[P_COUNT] = {};
				weigh(none, s, parts);
				double sum = 2 + varS(vx) + varS(vy) + varS(vz);
				for (int p = 0; p < P_COUNT; ++p)
					sum += parts[p];
				bytes += sum;
				r.parts[P_CREATED] += sum;
				Known n;
				n.state = s;
				n.vx = vx; n.vy = vy; n.vz = vz; n.t0 = fr.frame;
				known[it->first] = n;
				continue;
			}
			Known& c = k->second;
			const int64_t px = predict(c.state.x, c.vx, c.t0, fr.frame);
			const int64_t py = predict(c.state.y, c.vy, c.t0, fr.frame);
			const int64_t pz = predict(c.state.z, c.vz, c.t0, fr.frame);
			const bool strayed = std::llabs(s.x - px) > tolerance || std::llabs(s.y - py) > tolerance || std::llabs(s.z - pz) > tolerance
				|| (c.vx != 0 && vx == 0 && vy == 0) || (c.vy != 0 && vx == 0 && vy == 0);
			double cost = 0;
			if (strayed)
			{
				const double p = varS(s.x - px) + varS(s.y - py) + varS(s.z - pz) + (velocity ? varS(vx - c.vx) + varS(vy - c.vy) + varS(vz - c.vz) : 0);
				cost += p;
				r.parts[P_POSITION] += p;
				c.state.x = s.x; c.state.y = s.y; c.state.z = s.z;
				c.vx = vx; c.vy = vy; c.vz = vz; c.t0 = fr.frame;
			}
			EntityState rest = c.state;
			rest.x = s.x; rest.y = s.y; rest.z = s.z;
			if (rest != s || strayed)
			{
				double parts[P_COUNT] = {};
				weigh(rest, s, parts);
				for (int p = 0; p < P_COUNT; ++p)
				{
					cost += parts[p];
					r.parts[p] += parts[p];
				}
				if (rest == s)
				{
					cost += 1; // the mask that names the position
					r.parts[P_MASK] += 1;
				}
				cost += 1.3;
				r.parts[P_IDS] += 1.3;
				++r.entities;
				const int64_t keepX = c.state.x, keepY = c.state.y, keepZ = c.state.z;
				c.state = s;
				c.state.x = static_cast<int32_t>(keepX); c.state.y = static_cast<int32_t>(keepY); c.state.z = static_cast<int32_t>(keepZ);
			}
			bytes += cost;
		}
		r.bytes += bytes;
		r.objects += fr.view.size();
		++r.snapshots;
		before = &fr.view;
		beforeFrame = fr.frame;
	}
	r.deflate1 = r.deflate6 = r.bytes;
	return r;
}

/// Motion tracks: each object's state holds its position and angles at a base frame and how fast they
/// change, and the client works out where it is at any frame. The server re-bases a track only when the
/// object strays from it by more than a tolerance, so an object that moves on a straight line, or turns
/// its turret evenly, keeps the same state from snapshot to snapshot.
struct MotionOptions
{
	int64_t positionTolerance = 8;  ///< steps, 8 to a world unit
	int64_t angleTolerance = 256;   ///< of 65536 to the turn
	bool angles = true;             ///< orientation and turret have rates too
	bool ignoreZ = false;           ///< z of the ground the client finds itself
};

struct Track
{
	EntityState s;                  ///< x, y, z, orientation and turret at t0, the rest as they are
	int64_t v[5] = {};              ///< sixteenths of a step a frame: x, y, z, orientation, turret
	uint32_t t0 = 0;
};

struct TrackFrame
{
	uint32_t frame;
	std::map<EntityId, Track> tracks;
};

int64_t at(int64_t base, int64_t rate, uint32_t t0, uint32_t frame) { return base + rate * static_cast<int64_t>(frame - t0) / 16; }

std::vector<TrackFrame> trackMotion(const std::vector<Frame>& frames, const MotionOptions& o)
{
	std::vector<TrackFrame> out;
	std::map<EntityId, Track> tracks;
	const EntityMap* before = nullptr;
	uint32_t beforeFrame = 0;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		const Frame& fr = frames[i];
		std::map<EntityId, Track> next;
		for (EntityMap::const_iterator it = fr.view.begin(); it != fr.view.end(); ++it)
		{
			const EntityState& s = it->second;
			int64_t actual[5] = { s.x, s.y, o.ignoreZ ? 0 : s.z, s.orientation, s.turretAngle };
			int64_t rate[5] = {};
			if (before != nullptr)
			{
				EntityMap::const_iterator b = before->find(it->first);
				if (b != before->end() && b->second.templateId == s.templateId)
				{
					const int64_t dt = fr.frame - beforeFrame;
					const int64_t was[5] = { b->second.x, b->second.y, o.ignoreZ ? 0 : b->second.z, b->second.orientation, b->second.turretAngle };
					for (int a = 0; a < 3; ++a)
						rate[a] = (actual[a] - was[a]) * 16 / dt;
					if (o.angles)
						for (int a = 3; a < 5; ++a)
							rate[a] = static_cast<int64_t>(static_cast<int16_t>(static_cast<uint16_t>(actual[a] - was[a]))) * 16 / dt;
				}
			}
			std::map<EntityId, Track>::iterator old = tracks.find(it->first);
			bool rebase = old == tracks.end() || old->second.s.templateId != s.templateId || old->second.s.container != s.container;
			if (!rebase)
			{
				const Track& t = old->second;
				const int64_t base[5] = { t.s.x, t.s.y, o.ignoreZ ? 0 : t.s.z, t.s.orientation, t.s.turretAngle };
				for (int a = 0; a < 3 && !rebase; ++a)
					rebase = std::llabs(actual[a] - at(base[a], t.v[a], t.t0, fr.frame)) > o.positionTolerance;
				for (int a = 3; a < 5 && !rebase; ++a)
				{
					const int64_t predicted = o.angles ? at(base[a], t.v[a], t.t0, fr.frame) : base[a];
					const int64_t error = static_cast<int16_t>(static_cast<uint16_t>(actual[a] - predicted));
					rebase = std::llabs(error) > (o.angles ? o.angleTolerance : 0);
				}
			}
			Track t;
			if (rebase)
			{
				t.s = s;
				if (o.ignoreZ)
					t.s.z = 0;
				for (int a = 0; a < 5; ++a)
					t.v[a] = rate[a];
				t.t0 = fr.frame;
			}
			else
			{
				t = old->second;
				// Everything but the motion is the object's own.
				EntityState rest = s;
				rest.x = t.s.x; rest.y = t.s.y; rest.z = t.s.z; rest.orientation = t.s.orientation; rest.turretAngle = t.s.turretAngle;
				t.s = rest;
			}
			next[it->first] = t;
		}
		tracks.swap(next);
		out.push_back({ fr.frame, tracks });
		before = &fr.view;
		beforeFrame = fr.frame;
	}
	return out;
}

/// The bytes of the change of one track to another, ids included.
double trackDelta(const Track* a, const Track& b, double* parts)
{
	static const EntityState none;
	double cost = 0;
	double p[P_COUNT] = {};
	weigh(a ? a->s : none, b.s, p);
	const bool motion = !a || a->t0 != b.t0;
	if (!a)
	{
		double sum = 2;
		for (int q = 0; q < P_COUNT; ++q)
			sum += p[q];
		for (int q = 0; q < 5; ++q)
			sum += varS(b.v[q]);
		parts[P_CREATED] += sum;
		return sum;
	}
	if (!motion && a->s == b.s)
		return 0;
	for (int q = 0; q < P_COUNT; ++q)
	{
		cost += p[q];
		parts[q] += p[q];
	}
	if (motion)
	{
		double m = varU(b.t0 - a->t0);
		for (int q = 0; q < 5; ++q)
			m += varS(b.v[q] - a->v[q]);
		cost += m;
		parts[P_POSITION] += m;
		if (a->s == b.s)
		{
			cost += 1;
			parts[P_MASK] += 1;
		}
	}
	cost += 1.3;
	parts[P_IDS] += 1.3;
	return cost;
}

/// Bytes of the tracks with the snapshots of now: against the view the client acknowledged, roundTrip
/// frames ago, or against the snapshot before for the other scheme, which repeats nothing (roundTrip 0).
Result trackCost(const std::vector<TrackFrame>& frames, uint32_t roundTrip)
{
	Result r;
	const uint32_t step = frames.size() > 1 ? frames[1].frame - frames[0].frame : 1;
	const size_t back = roundTrip == 0 ? 1 : (roundTrip + step - 1) / step;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		static const std::map<EntityId, Track> empty;
		const std::map<EntityId, Track>& base = i >= back ? frames[i - back].tracks : empty;
		const std::map<EntityId, Track>& now = frames[i].tracks;
		double bytes = 12;
		r.parts[P_HEADER] += 12;
		for (std::map<EntityId, Track>::const_iterator it = base.begin(); it != base.end(); ++it)
			if (now.count(it->first) == 0)
			{
				bytes += 2;
				r.parts[P_REMOVED] += 2;
			}
		for (std::map<EntityId, Track>::const_iterator it = now.begin(); it != now.end(); ++it)
		{
			std::map<EntityId, Track>::const_iterator b = base.find(it->first);
			const double c = trackDelta(b == base.end() ? nullptr : &b->second, it->second, r.parts);
			if (c > 0)
				++r.entities;
			bytes += c;
		}
		r.bytes += bytes;
		r.objects += now.size();
		++r.snapshots;
	}
	r.deflate1 = r.deflate6 = r.bytes;
	return r;
}

void printEstimate(const char* name, const Result& r, double snapshotsPerSecond)
{
	const double perSnapshot = r.bytes / r.snapshots;
	std::printf("%-34s %6.0f objects, %7.0f B/snapshot, %6.1f KB/s; %5.0f entities sent a snapshot\n", name, r.objects / r.snapshots, perSnapshot,
		perSnapshot * snapshotsPerSecond / 1024, r.entities / r.snapshots);
	printParts(r);
}

/// What changes from one snapshot frame to the next, by field: what protocol 13 has to send at the least.
void changesByField(const std::vector<Frame>& frames)
{
	static const char* names[18] = { "motion", "position", "orientation", "turret", "health", "model", "shot", "tilt", "status",
		"turret pitch", "owner", "veterancy", "construction", "container", "supply", "vision spied", "shroud range", "template" };
	double counts[18] = {};
	double changed = 0, created = 0, removed = 0;
	for (size_t i = 1; i < frames.size(); ++i)
	{
		const EntityMap& a = frames[i - 1].view;
		const EntityMap& b = frames[i].view;
		for (EntityMap::const_iterator it = b.begin(); it != b.end(); ++it)
		{
			EntityMap::const_iterator was = a.find(it->first);
			if (was == a.end()) { ++created; continue; }
			const uint32_t f = getChangedFields(was->second, it->second);
			if (f == 0) continue;
			++changed;
			for (int bit = 0; bit < 18; ++bit)
				if (f & (1u << bit)) ++counts[bit];
		}
		for (EntityMap::const_iterator it = a.begin(); it != a.end(); ++it)
			if (b.count(it->first) == 0) ++removed;
	}
	const double n = frames.size() - 1;
	std::printf("changes a snapshot: %.1f objects changed, %.2f created, %.2f removed; fields:", changed / n, created / n, removed / n);
	for (int bit = 0; bit < 18; ++bit)
		if (counts[bit] > 0)
			std::printf(" %s %.1f", names[bit], counts[bit] / n);
	std::printf("\n");
}

/// The views through the snapshots of protocol 13 (ViewStream.h), with half the round trip each way and lost
/// datagrams; the client's acknowledgement goes with its next frame. Checks that the client ends with the view.
Result viewStream(const std::vector<Frame>& frames, uint32_t roundTrip, uint32_t lossPercent, bool* exact)
{
	Result r;
	ViewSender sender;
	ViewReceiver receiver;
	std::deque<std::pair<uint32_t, std::vector<uint8_t> > > toClient;
	std::deque<std::pair<uint32_t, std::pair<uint32_t, uint64_t> > > toServer;
	uint32_t seed = 4242;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		const Frame& fr = frames[i];
		while (!toClient.empty() && toClient.front().first <= fr.frame)
		{
			receiver.receive(toClient.front().second.data(), toClient.front().second.size());
			toClient.pop_front();
			toServer.push_back(std::make_pair(fr.frame + roundTrip / 2, std::make_pair(receiver.getAcknowledgedSequence(), static_cast<uint64_t>(receiver.getReceivedBefore()) | static_cast<uint64_t>(receiver.getPartial()) << 32)));
		}
		while (!toServer.empty() && toServer.front().first <= fr.frame)
		{
			sender.acknowledge(toServer.front().second.first, static_cast<uint32_t>(toServer.front().second.second), static_cast<uint32_t>(toServer.front().second.second >> 32));
			toServer.pop_front();
		}
		const std::vector<uint8_t> snapshot = sender.buildSnapshot(fr.frame, fr.view);
		r.bytes += snapshot.size();
		r.deflate1 += deflated(snapshot, 1);
		r.deflate6 += deflated(snapshot, 6);
		r.objects += fr.view.size();
		++r.snapshots;
		seed = seed * 1103515245u + 12345u;
		if ((seed >> 16) % 100 >= lossPercent)
			toClient.push_back(std::make_pair(fr.frame + roundTrip - roundTrip / 2, snapshot));
	}
	r.repeatOnly = static_cast<double>(sender.getObjectsSentAgain());
	r.entities = static_cast<double>(sender.getLostSnapshots());
	// The network heals: the client must end with the view of the last frame.
	for (uint32_t extra = 1; extra <= 60; ++extra)
	{
		const uint32_t frame = frames.back().frame + extra;
		const std::vector<uint8_t> snapshot = sender.buildSnapshot(frame, frames.back().view);
		receiver.receive(snapshot.data(), snapshot.size());
		sender.acknowledge(receiver.getAcknowledgedSequence(), receiver.getReceivedBefore(), receiver.getPartial());
	}
	if (exact)
		*exact = receiver.getView() == frames.back().view && receiver.isLatestComplete();
	return r;
}

void printStream(const char* name, const Result& r, double snapshotsPerSecond, bool exact)
{
	const double perSnapshot = r.bytes / r.snapshots;
	std::printf("%-44s %6.0f objects, %6.0f B/snapshot, %6.1f KB/s; deflate-1 %5.1f KB/s (x%.2f); %4.0f lost, %5.0f objects sent again; %s\n",
		name, r.objects / r.snapshots, perSnapshot, perSnapshot * snapshotsPerSecond / 1024, r.deflate1 / r.snapshots * snapshotsPerSecond / 1024,
		r.bytes / r.deflate1, r.entities, r.repeatOnly, exact ? "the client ends exact" : "THE CLIENT DIFFERS");
}

uint64_t s_reasons[MotionTracker::REASON_COUNT];
std::map<uint32_t, uint64_t> s_tracksByKind;

/// A trace of every frame without tracks (motionTracks=0, snapshotsPerSecond=60): the tracker runs every frame
/// as on the server, protocol 13 sends every other frame with this round trip and no loss.
Result trackAndStream(const std::vector<Frame>& frames, const MotionTracker::Tolerances& tolerances, uint32_t roundTrip, uint64_t* tracks,
	const std::vector<uint32_t>& looseKinds)
{
	MotionTracker tracker(tolerances);
	if (!looseKinds.empty())
		tracker.setLooseKinds(looseKinds, MotionTracker::looseTolerances());
	std::vector<Frame> tracked;
	tracked.reserve(frames.size() / 2 + 1);
	*tracks = 0;
	for (size_t i = 0; i < frames.size(); ++i)
	{
		Frame f = frames[i];
		for (EntityMap::iterator it = f.view.begin(); it != f.view.end(); ++it)
		{
			tracker.track(f.frame, it->first, it->second);
			if (it->second.motionFrame == f.frame && i > 0 && frames[i - 1].view.count(it->first))
				++s_tracksByKind[it->second.templateId];
		}
		tracker.forgetOthers(f.frame);
		*tracks += tracker.takeNewTracks();
		uint64_t now[MotionTracker::REASON_COUNT];
		tracker.takeReasons(now);
		for (int q = 0; q < MotionTracker::REASON_COUNT; ++q)
			s_reasons[q] += now[q];
		if (f.frame % 2 == 0)
			tracked.push_back(std::move(f));
	}
	bool exact = false;
	Result r = viewStream(tracked, roundTrip, 0, &exact);
	if (!exact)
		std::printf("    THE CLIENT DIFFERS\n");
	// What the changes from one snapshot to the next cost, by part, and how much of it debris.
	static const EntityState none;
	double debris = 0, total = 0;
	for (size_t i = 1; i < tracked.size(); ++i)
		for (EntityMap::const_iterator it = tracked[i].view.begin(); it != tracked[i].view.end(); ++it)
		{
			EntityMap::const_iterator was = tracked[i - 1].view.find(it->first);
			double parts[P_COUNT] = {};
			weigh(was == tracked[i - 1].view.end() ? none : was->second, it->second, parts);
			double sum = 0;
			for (int q = 0; q < P_COUNT; ++q)
				sum += parts[q];
			if (sum <= 1)
				continue;
			sum += 2;
			parts[P_IDS] += 2;
			for (int q = 0; q < P_COUNT; ++q)
				r.parts[q] += parts[q];
			total += sum;
			if (it->second.templateId == 1960)
				debris += sum;
		}
	std::printf("    changes %.1f KB/s, of them debris %.1f KB/s;", total / tracked.size() * 30 / 1024, debris / tracked.size() * 30 / 1024);
	printParts(r);
	r.repeatOnly = static_cast<double>(*tracks);
	return r;
}

} // namespace

int main(int argc, char** argv)
{
	if (argc < 2)
	{
		std::fprintf(stderr, "lab <trace> [owner]\n");
		return 1;
	}
	const std::vector<Frame> frames = readTrace(argv[1]);
	if (frames.size() < 2)
		return 1;
	const uint32_t step = frames[1].frame - frames[0].frame;
	if (step == 1)
	{
		// Every frame, without tracks: the tracker's settings side by side.
		struct Variant { const char* name; MotionTracker::Tolerances t; bool loose; };
		MotionTracker::Tolerances base;
		std::vector<Variant> variants;
		MotionTracker::Tolerances v = base; v.longRates = false; variants.push_back({ "rates of the last frames only", v, false });
		variants.push_back({ "best of three rates", base, false });
		variants.push_back({ "+ debris loose", base, true });
		v = base; v.tilt = 512; variants.push_back({ "+ debris loose, tilt 2.8 deg", v, true });
		v = base; v.tilt = 512; v.angle = 512; variants.push_back({ "+ debris loose, tilt, angles 2.8 deg", v, true });
		v = base; v.tilt = 512; v.angle = 512; v.position = 16; variants.push_back({ "+ debris loose, all doubled", v, true });
		std::printf("%s: %zu frames without tracks, %u to %u\n", argv[1], frames.size(), frames.front().frame, frames.back().frame);
		std::map<uint32_t, std::string> names;
		if (const char* file = std::getenv("NAMES"))
			if (FILE* n = std::fopen(file, "r"))
			{
				unsigned id; char name[256];
				while (std::fscanf(n, "%u %255s", &id, name) == 2)
					names[id] = name;
				std::fclose(n);
			}
		for (const Variant& variant : variants)
		{
			for (uint64_t& q : s_reasons)
				q = 0;
			s_tracksByKind.clear();
			uint64_t tracks = 0;
			const Result r = trackAndStream(frames, variant.t, 12, &tracks, variant.loose ? std::vector<uint32_t>{ 1960 } : std::vector<uint32_t>());
			std::printf("%-34s %6.0f objects, %6.0f B/snapshot, %6.1f KB/s at 30 a second, 200 ms; deflate-1 %5.1f KB/s; %.1f new tracks a second\n", variant.name,
				r.objects / r.snapshots, r.bytes / r.snapshots, r.bytes / r.snapshots * 30 / 1024, r.deflate1 / r.snapshots * 30 / 1024, tracks / (frames.size() / 60.0));
			const double seconds = frames.size() / 60.0;
			std::printf("    new tracks a second: new %.0f, ground %.0f, height %.0f, orientation %.0f, turret %.0f\n", s_reasons[0] / seconds,
				s_reasons[1] / seconds, s_reasons[2] / seconds, s_reasons[3] / seconds, s_reasons[4] / seconds);
			std::vector<std::pair<uint64_t, uint32_t> > top;
			for (const auto& k : s_tracksByKind)
				top.push_back(std::make_pair(k.second, k.first));
			std::sort(top.rbegin(), top.rend());
			std::printf("    by kind:");
			for (size_t k = 0; k < top.size() && k < 8; ++k)
				std::printf(" %s %.0f", names.count(top[k].second) ? names[top[k].second].c_str() : std::to_string(top[k].second).c_str(), top[k].first / seconds);
			std::printf("\n");
		}
		return 0;
	}
	const double perSecond = 60.0 / step;
	const int owner = argc > 2 ? std::atoi(argv[2]) : -1;
	std::printf("%s: %zu snapshots, frames %u to %u, every %u frames\n", argv[1], frames.size(), frames.front().frame, frames.back().frame, step);
	const uint32_t trips[] = { 6, 12 };
	for (uint32_t trip : trips)
	{
		char name[64];
		std::snprintf(name, sizeof(name), "now, round trip %u ms", trip * 1000 / 60);
		const Result r = run(frames, trip);
		print(name, r, perSecond);
		printParts(r);
	}
	for (uint32_t trip : trips)
		for (uint32_t loss : { 0u, 3u })
		{
			char name[96];
			std::snprintf(name, sizeof(name), "protocol 13, round trip %u ms, %u%% lost", trip * 1000 / 60, loss);
			bool exact = false;
			const Result r = viewStream(frames, trip, loss, &exact);
			printStream(name, r, perSecond, exact);
		}
	changesByField(frames);
	if (std::getenv("STREAM_ONLY"))
		return 0;
	printEstimate("changed fields only, no repeats", dirtyFields(frames, 0, false), perSecond);
	printEstimate("+ velocity, 1 unit tolerance", dirtyFields(frames, 8, true), perSecond);
	struct Case { const char* name; MotionOptions o; };
	MotionOptions m;
	Case cases[4];
	cases[0] = { "tracks of position", m };
	cases[0].o.angles = false;
	cases[1] = { "tracks of position and angles", m };
	cases[2] = { "tracks, z from the ground", m };
	cases[2].o.ignoreZ = true;
	cases[3] = { "tracks, z ground, 2 units, 2.8 deg", m };
	cases[3].o.ignoreZ = true;
	cases[3].o.positionTolerance = 16;
	cases[3].o.angleTolerance = 512;
	for (const Case& c : cases)
	{
		const std::vector<TrackFrame> tracks = trackMotion(frames, c.o);
		char name[96];
		std::snprintf(name, sizeof(name), "%s, against acked 200 ms", c.name);
		printEstimate(name, trackCost(tracks, 12), perSecond);
		std::snprintf(name, sizeof(name), "%s, against acked 100 ms", c.name);
		printEstimate(name, trackCost(tracks, 6), perSecond);
		std::snprintf(name, sizeof(name), "%s, no repeats", c.name);
		printEstimate(name, trackCost(tracks, 0), perSecond);
	}
	std::vector<Frame> variant;
	coarser(frames, variant, owner);
	print("coarser positions and angles, 200 ms", run(variant, 12), perSecond);
	if (owner >= 0)
	{
		offScreenSlower(frames, variant, owner);
		print("off screen every 4th, 200 ms", run(variant, 12), perSecond);
		std::vector<Frame> both;
		coarser(variant, both, owner);
		print("both, 200 ms", run(both, 12), perSecond);
	}
	return 0;
}
