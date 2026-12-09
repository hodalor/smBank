/**
 * ServerLog + ActivityLog retention (30–90 days).
 * - One-shot purge of all existing logs when PURGE_LOGS_ON_START=true (or first deploy helper)
 * - TTL indexes so Mongo auto-deletes old docs
 * - Daily cleanup job as backup
 */

function clampRetentionDays(raw, fallback = 60) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(90, Math.max(30, Math.floor(n)));
}

function getRetentionDays() {
  return clampRetentionDays(process.env.LOG_RETENTION_DAYS, 60);
}

function retentionCutoff(days = getRetentionDays()) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

async function ensureTtlIndex(collection, name, expireAfterSeconds) {
  if (!collection) return;
  const indexes = await collection.indexes().catch(() => []);
  const existing = (indexes || []).find((idx) => idx.name === name || (idx.key && idx.key.ts === 1 && idx.expireAfterSeconds != null));
  if (existing) {
    if (existing.expireAfterSeconds === expireAfterSeconds && existing.name === name) return;
    // TTL seconds cannot be altered in place — drop and recreate
    try { await collection.dropIndex(existing.name); } catch {}
  }
  await collection.createIndex({ ts: 1 }, { expireAfterSeconds, name });
}

async function applyLogRetentionIndexes(Models, days = getRetentionDays()) {
  if (!Models) return;
  const seconds = days * 24 * 60 * 60;
  if (Models.ServerLog) {
    await ensureTtlIndex(Models.ServerLog.collection, 'serverlogs_ts_ttl', seconds);
  }
  if (Models.ActivityLog) {
    await ensureTtlIndex(Models.ActivityLog.collection, 'activitylogs_ts_ttl', seconds);
  }
  console.log(`log retention TTL set to ${days} days`);
}

async function purgeAllLogs(Models) {
  if (!Models) return { serverlogs: 0, activitylogs: 0 };
  const out = { serverlogs: 0, activitylogs: 0 };
  // drop is far faster than deleteMany on hundreds of thousands of docs
  if (Models.ServerLog) {
    try {
      out.serverlogs = await Models.ServerLog.estimatedDocumentCount().catch(() => 0);
      await Models.ServerLog.collection.drop();
    } catch (e) {
      const r = await Models.ServerLog.deleteMany({});
      out.serverlogs = r.deletedCount || out.serverlogs;
    }
    try { await Models.ServerLog.createCollection(); } catch {}
  }
  if (Models.ActivityLog) {
    try {
      out.activitylogs = await Models.ActivityLog.estimatedDocumentCount().catch(() => 0);
      await Models.ActivityLog.collection.drop();
    } catch (e) {
      const r = await Models.ActivityLog.deleteMany({});
      out.activitylogs = r.deletedCount || out.activitylogs;
    }
    try { await Models.ActivityLog.createCollection(); } catch {}
  }
  return out;
}

async function purgeOldLogs(Models, days = getRetentionDays()) {
  if (!Models) return { serverlogs: 0, activitylogs: 0 };
  const cutoff = retentionCutoff(days);
  const out = { serverlogs: 0, activitylogs: 0, cutoff: cutoff.toISOString(), days };
  if (Models.ServerLog) {
    const r = await Models.ServerLog.deleteMany({ ts: { $lt: cutoff } });
    out.serverlogs = r.deletedCount || 0;
  }
  if (Models.ActivityLog) {
    const r = await Models.ActivityLog.deleteMany({ ts: { $lt: cutoff } });
    out.activitylogs = r.deletedCount || 0;
  }
  return out;
}

/**
 * Call after Mongo is connected.
 * - Always ensure TTL indexes
 * - If PURGE_LOGS_ON_START=true, wipe all server/activity logs once
 * - Otherwise delete anything older than retention
 */
async function runLogRetentionStartup(Models, { clearFileStores } = {}) {
  const days = getRetentionDays();
  await applyLogRetentionIndexes(Models, days);

  const wipe = String(process.env.PURGE_LOGS_ON_START || '').toLowerCase() === 'true';
  let result;
  if (wipe) {
    result = await purgeAllLogs(Models);
    console.log(`purged ALL logs: serverlogs=${result.serverlogs}, activitylogs=${result.activitylogs}`);
  } else {
    result = await purgeOldLogs(Models, days);
    if (result.serverlogs || result.activitylogs) {
      console.log(`purged old logs (>${days}d): serverlogs=${result.serverlogs}, activitylogs=${result.activitylogs}`);
    }
  }

  if (wipe && typeof clearFileStores === 'function') {
    try { clearFileStores(); } catch {}
  }
  return { days, wipe, ...result };
}

function startLogRetentionSchedule(getModelsFn, intervalMs = 24 * 60 * 60 * 1000) {
  setInterval(() => {
    try {
      const Models = typeof getModelsFn === 'function' ? getModelsFn() : null;
      if (!Models) return;
      purgeOldLogs(Models).then((r) => {
        if (r.serverlogs || r.activitylogs) {
          console.log(`scheduled log cleanup: serverlogs=${r.serverlogs}, activitylogs=${r.activitylogs}`);
        }
      }).catch(() => {});
    } catch {}
  }, intervalMs);
}

module.exports = {
  getRetentionDays,
  clampRetentionDays,
  applyLogRetentionIndexes,
  purgeAllLogs,
  purgeOldLogs,
  runLogRetentionStartup,
  startLogRetentionSchedule,
};
