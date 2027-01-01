export function mergeDiscordSnapshot(previous, incoming, checkedAt) {
  const byId = new Map(previous.map(row => [row.id, row]));
  return incoming.map(row => {
    if (!row.status_source || row.status_source === 'postgres') return row;
    if (Object.hasOwn(row, 'discord')) return { ...row, discordCheckedAt: checkedAt, discordStale: false };
    const old = byId.get(row.id);
    if (old?.status_source !== row.status_source || old.ping_token !== row.ping_token || !Object.hasOwn(old, 'discord')) return row;
    return { ...row, discord: old.discord, discordCheckedAt: old.discordCheckedAt, discordStale: true };
  });
}

export function mergeDiscordPoll(rows, updates, checkedAt) {
  return rows.map(row => {
    if (!row.status_source || row.status_source === 'postgres') return row;
    if (Object.hasOwn(updates, row.id)) return { ...row, discord: updates[row.id], discordCheckedAt: checkedAt, discordStale: false };
    return row.discordCheckedAt ? { ...row, discordStale: true } : row;
  });
}
