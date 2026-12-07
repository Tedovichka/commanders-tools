/*
**	Command & Conquer Generals Zero Hour(tm)
**	Copyright 2026 TheSuperHackers
**
**	This program is free software: you can redistribute it and/or modify
**	it under the terms of the GNU General Public License as published by
**	the Free Software Foundation, either version 3 of the License, or
**	(at your option) any later version.
**
**	This program is distributed in the hope that it will be useful,
**	but WITHOUT ANY WARRANTY; without even the implied warranty of
**	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
**	GNU General Public License for more details.
**
**	You should have received a copy of the GNU General Public License
**	along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

// Delta compressed snapshots of what one player is allowed to see.
//
// The server encodes every snapshot against the newest snapshot that the client has
// acknowledged. Lost or reordered datagrams therefore never break the stream: the client
// still holds that baseline, and the server falls back to a full snapshot when it no
// longer remembers it. This is the scheme Quake 3 made popular.
//
// Snapshot layout, all integers as variable length integers:
//   sequence, baseline sequence (0 for a full snapshot), logic frame, flags (SNAPSHOT_COMPLETE)
//   removed count, removed ids
//   created count, for each: id, delta against a default EntityState
//   updated count, for each: id, delta against the baseline state
// Ids in each list are ascending and stored as the difference to the previous id.
//
// A snapshot may carry only part of the differences, to stay within a size budget: the rest
// follows in later snapshots. What it carries is what the client has after applying it, so the
// server keeps that as the snapshot's view. Every difference that a snapshot sent since the
// baseline carried goes into each following snapshot again, until the client acknowledges one of
// them: otherwise a client that applied a newer snapshot would fall back to the baseline state.

#pragma once

#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <vector>

#include "EntityState.h"
#include "SnapshotCodec.h"

namespace Protocol12
{
using namespace NetAuthority;

/// Server side. One instance per connected client.
class SnapshotSender
{
public:
	/// maxBytes limits the size of a snapshot, 0 for no limit. Differences that must be repeated
	/// go in even beyond it, so a snapshot can be somewhat larger.
	explicit SnapshotSender(size_t historySize = 64, size_t maxBytes = 0);

	/// Encodes the client's current view. The view must contain only what the client may know.
	std::vector<uint8_t> buildSnapshot(uint32_t frame, const EntityMap& view);

	/// Whether the last snapshot left differences for later ones.
	bool isBehind() const { return m_behind; }

	/// The view that the client has after applying this snapshot, while it is in the history.
	const EntityMap* getSentView(uint32_t sequence) const { return findSent(sequence); }

	/// Records that the client received the snapshot with this sequence.
	void acknowledge(uint32_t sequence);

	uint32_t getLastAcknowledged() const { return m_lastAcknowledged; }

	/// The sequence of the last snapshot built, 0 before the first.
	uint32_t getNewestSequence() const { return m_nextSequence - 1; }

private:
	struct SentSnapshot
	{
		uint32_t sequence;
		EntityMap view;
	};

	const EntityMap* findSent(uint32_t sequence) const;

	std::deque<SentSnapshot> m_history;
	EntityMap m_spare;                           ///< Memory for the view of the next snapshot
	size_t m_historySize;
	size_t m_maxBytes;
	uint32_t m_nextSequence;
	uint32_t m_lastAcknowledged;
	std::map<EntityId, uint32_t> m_lastCarried;  ///< The newest snapshot that carried a difference of the entity
	EntityId m_resumeAt;                         ///< Where the next snapshot starts with differences left out
	bool m_behind;
};

} // namespace Protocol12
