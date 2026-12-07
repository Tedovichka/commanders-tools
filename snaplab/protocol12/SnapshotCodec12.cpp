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

#include "SnapshotCodec12.h"

namespace Protocol12
{

namespace
{

const EntityMap& getEmptyView()
{
	static const EntityMap empty;
	return empty;
}

void writeIdList(ByteWriter& writer, const std::vector<EntityId>& ids)
{
	writer.writeVarU64(ids.size());
	EntityId previous = 0;
	for (size_t i = 0; i < ids.size(); ++i)
	{
		writer.writeVarU64(ids[i] - previous);
		previous = ids[i];
	}
}

// Reads the next id of an ascending list. The first id may be zero, every following id must grow.
bool readNextId(ByteReader& reader, bool isFirst, EntityId& previous, EntityId& out)
{
	uint32_t delta;
	if (!reader.readVarU32(delta))
		return false;
	if (!isFirst && delta == 0)
		return false;
	const uint64_t id = static_cast<uint64_t>(previous) + delta;
	if (id > UINT32_MAX)
		return false;
	out = static_cast<EntityId>(id);
	previous = out;
	return true;
}

// Rejects counts that cannot fit into the remaining bytes, so malformed data cannot make us allocate.
bool readCount(ByteReader& reader, size_t totalSize, uint32_t& out)
{
	if (!reader.readVarU32(out))
		return false;
	return out <= totalSize - reader.getPosition();
}

} // namespace

// ------------------------------------------------------------------------------------------------
SnapshotSender::SnapshotSender(size_t historySize, size_t maxBytes)
	: m_historySize(historySize > 0 ? historySize : 1)
	, m_maxBytes(maxBytes)
	, m_nextSequence(1)
	, m_lastAcknowledged(0)
	, m_resumeAt(0)
	, m_behind(false)
{
}

const EntityMap* SnapshotSender::findSent(uint32_t sequence) const
{
	for (std::deque<SentSnapshot>::const_iterator it = m_history.begin(); it != m_history.end(); ++it)
	{
		if (it->sequence == sequence)
			return &it->view;
	}
	return nullptr;
}

std::vector<uint8_t> SnapshotSender::buildSnapshot(uint32_t frame, const EntityMap& view)
{
	uint32_t baselineSequence = 0;
	const EntityMap* baseline = &getEmptyView();
	if (m_lastAcknowledged != 0)
	{
		const EntityMap* found = findSent(m_lastAcknowledged);
		if (found != nullptr)
		{
			baseline = found;
			baselineSequence = m_lastAcknowledged;
		}
	}

	// A difference of the view against the baseline, with its encoded delta in 'deltas'.
	struct Difference
	{
		enum Kind { REMOVED, CREATED, UPDATED };
		EntityId id;
		Kind kind;
		size_t offset;
		size_t size;
	};
	std::vector<Difference> differences;
	ByteWriter deltas;
	const EntityState defaultState;

	// Both maps are sorted by id, so one merge pass finds every difference.
	EntityMap::const_iterator oldIt = baseline->begin();
	EntityMap::const_iterator newIt = view.begin();
	while (oldIt != baseline->end() || newIt != view.end())
	{
		Difference difference;
		difference.offset = deltas.getSize();
		if (newIt == view.end() || (oldIt != baseline->end() && oldIt->first < newIt->first))
		{
			difference.id = oldIt->first;
			difference.kind = Difference::REMOVED;
			++oldIt;
		}
		else if (oldIt == baseline->end() || newIt->first < oldIt->first)
		{
			difference.id = newIt->first;
			difference.kind = Difference::CREATED;
			writeEntityDelta(deltas, defaultState, newIt->second);
			++newIt;
		}
		else
		{
			const bool changed = oldIt->second != newIt->second;
			if (changed)
			{
				difference.id = newIt->first;
				difference.kind = Difference::UPDATED;
				writeEntityDelta(deltas, oldIt->second, newIt->second);
			}
			++oldIt;
			++newIt;
			if (!changed)
				continue;
		}
		difference.size = deltas.getSize() - difference.offset;
		differences.push_back(difference);
	}

	// Differences that an unacknowledged snapshot carried must go in again. Removals are cheap and
	// come next, then the rest from where the last snapshot stopped, so that nothing waits forever.
	std::vector<bool> carried(differences.size(), false);
	size_t bytes = 35; // Header and list counts, at most five bytes each
	std::map<EntityId, uint32_t>::iterator last = m_lastCarried.begin();
	for (size_t i = 0; i < differences.size(); ++i)
	{
		while (last != m_lastCarried.end() && last->first < differences[i].id)
			++last;
		if (last != m_lastCarried.end() && last->first == differences[i].id && last->second > baselineSequence)
		{
			carried[i] = true;
			bytes += 5 + differences[i].size;
		}
	}
	m_behind = false;
	for (size_t i = 0; i < differences.size(); ++i)
	{
		if (carried[i] || differences[i].kind != Difference::REMOVED)
			continue;
		if (m_maxBytes != 0 && bytes + 5 > m_maxBytes)
		{
			m_behind = true;
			break;
		}
		carried[i] = true;
		bytes += 5;
	}
	if (!m_behind)
	{
		size_t start = 0;
		while (start < differences.size() && differences[start].id < m_resumeAt)
			++start;
		for (size_t n = 0; n < differences.size(); ++n)
		{
			const size_t i = (start + n) % differences.size();
			if (carried[i])
				continue;
			if (m_maxBytes != 0 && bytes + 5 + differences[i].size > m_maxBytes)
			{
				m_behind = true;
				m_resumeAt = differences[i].id;
				break;
			}
			carried[i] = true;
			bytes += 5 + differences[i].size;
		}
	}

	std::vector<EntityId> removed;
	std::vector<size_t> created;
	std::vector<size_t> updated;
	for (size_t i = 0; i < differences.size(); ++i)
	{
		if (!carried[i])
			continue;
		if (differences[i].kind == Difference::REMOVED)
			removed.push_back(differences[i].id);
		else if (differences[i].kind == Difference::CREATED)
			created.push_back(i);
		else
			updated.push_back(i);
	}

	const uint32_t sequence = m_nextSequence++;

	ByteWriter writer;
	writer.writeVarU64(sequence);
	writer.writeVarU64(baselineSequence);
	writer.writeVarU64(frame);
	writer.writeVarU64(m_behind ? 0 : SNAPSHOT_COMPLETE);

	writeIdList(writer, removed);

	const std::vector<size_t>* lists[2] = { &created, &updated };
	for (size_t list = 0; list < 2; ++list)
	{
		writer.writeVarU64(lists[list]->size());
		EntityId previous = 0;
		for (size_t n = 0; n < lists[list]->size(); ++n)
		{
			const Difference& difference = differences[(*lists[list])[n]];
			writer.writeVarU64(difference.id - previous);
			previous = difference.id;
			writer.writeBytes(deltas.getBytes().data() + difference.offset, difference.size);
		}
	}

	// The client has the baseline with the carried differences once it applied the snapshot. It
	// is built in the spare view while the baseline, which may be the oldest one, is still there.
	EntityMap& reused = m_spare;
	reused.clear();
	if (!m_behind)
	{
		reused.reserve(view.size());
		for (EntityMap::const_iterator it = view.begin(); it != view.end(); ++it)
			reused.pushBack(it->first, it->second);
	}
	else
	{
		// One walk over the baseline and the differences, which are both in the order of the ids:
		// removals and updates name entities of the baseline, creations come between them.
		reused.reserve(baseline->size() + created.size());
		size_t d = 0;
		for (EntityMap::const_iterator it = baseline->begin(); it != baseline->end(); ++it)
		{
			for (; d < differences.size() && differences[d].id < it->first; ++d)
			{
				if (carried[d] && differences[d].kind == Difference::CREATED)
					reused.pushBack(differences[d].id, view.find(differences[d].id)->second);
			}
			if (d < differences.size() && differences[d].id == it->first)
			{
				const bool isCarried = carried[d];
				const Difference::Kind kind = differences[d].kind;
				++d;
				if (isCarried && kind == Difference::REMOVED)
					continue;
				if (isCarried && kind == Difference::UPDATED)
				{
					reused.pushBack(it->first, view.find(it->first)->second);
					continue;
				}
			}
			reused.pushBack(it->first, it->second);
		}
		for (; d < differences.size(); ++d)
		{
			if (carried[d] && differences[d].kind == Difference::CREATED)
				reused.pushBack(differences[d].id, view.find(differences[d].id)->second);
		}
	}
	m_history.push_back(SentSnapshot());
	m_history.back().sequence = sequence;
	m_history.back().view.swap(reused);
	// The oldest snapshot of a full history leaves its memory for the next one.
	while (m_history.size() > m_historySize)
	{
		m_spare.swap(m_history.front().view);
		m_history.pop_front();
	}

	for (size_t i = 0; i < differences.size(); ++i)
	{
		if (carried[i])
			m_lastCarried[differences[i].id] = sequence;
	}
	// Entries that no unacknowledged snapshot needs any more.
	for (std::map<EntityId, uint32_t>::iterator it = m_lastCarried.begin(); it != m_lastCarried.end();)
	{
		if (it->second <= baselineSequence && baselineSequence != 0)
			m_lastCarried.erase(it++);
		else
			++it;
	}

	return writer.getBytes();
}

void SnapshotSender::acknowledge(uint32_t sequence)
{
	// Acknowledgements may arrive out of order. Only a newer one that we actually sent moves the baseline.
	if (sequence > m_lastAcknowledged && sequence < m_nextSequence)
		m_lastAcknowledged = sequence;
}

} // namespace Protocol12
