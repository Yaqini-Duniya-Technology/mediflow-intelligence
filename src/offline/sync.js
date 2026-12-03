import { db, getDeviceId } from "./database";
import { supabase } from "../lib/supabase";

let syncInFlight = null;

const QUEUE_ORDER = [
  "inventory",
  "resourceRequest",
  "transfer",
  "stockMovement",
];

const LOCAL_TABLES = {
  inventory: "inventory",
  resourceRequest: "resourceRequests",
  transfer: "transfers",
  stockMovement: "stockMovements",
};

function toIso(value) {
  if (!value) return new Date().toISOString();

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime())
    ? new Date().toISOString()
    : date.toISOString();
}

function validLocalId(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

function sameSnapshot(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// --------------------------------------------------
// MAPPING HELPERS
// --------------------------------------------------

async function getRemoteMapping(entity, localId) {
  if (!validLocalId(localId)) return null;

  return db.syncMappings
    .where("[entity+localId]")
    .equals([entity, Number(localId)])
    .first();
}

async function saveMapping(entity, localId, remote) {
  if (!validLocalId(localId) || !remote?.id) return;

  const existingRows = await db.syncMappings
    .where("[entity+localId]")
    .equals([entity, Number(localId)])
    .toArray();

  const existing = existingRows[0];

  const row = {
    ...(existing || {}),
    entity,
    localId: Number(localId),
    remoteId: remote.id,
    remoteDeviceId: remote.device_id ?? null,
    remoteLocalId: remote.local_id ?? null,
  };

  if (existing?.id != null) {
    await db.syncMappings.put({
      ...row,
      id: existing.id,
    });
  } else {
    await db.syncMappings.add(row);
  }

  // Remove duplicate local mapping metadata if present.
  for (const duplicate of existingRows.slice(1)) {
    if (duplicate.id != null) {
      await db.syncMappings.delete(duplicate.id);
    }
  }
}

async function getRemoteId(entity, localId) {
  const mapping = await getRemoteMapping(entity, localId);

  return mapping?.remoteId ?? null;
}

async function hasPendingChange(entity, localId) {
  if (!validLocalId(localId)) return false;

  return Boolean(
    await db.syncQueue
      .where("synced")
      .equals(0)
      .filter(
        entry =>
          entry.entity === entity &&
          Number(entry.recordId) === Number(localId)
      )
      .first()
  );
}

async function getLocalRecord(entity, localId) {
  if (!validLocalId(localId)) return null;

  const tableName = LOCAL_TABLES[entity];

  if (!tableName) return null;

  return db[tableName].get(Number(localId));
}

async function markQueueEntriesSynced(
  entries,
  entity,
  localId,
  snapshot
) {
  await db.transaction(
    "rw",
    db.syncQueue,
    db.inventory,
    db.resourceRequests,
    db.transfers,
    db.stockMovements,
    async () => {
      const current = await getLocalRecord(entity, localId);

      // Do not acknowledge an upload if the local record
      // changed while the network request was running.
      if (!current || !sameSnapshot(current, snapshot)) return;

      for (const entry of entries) {
        await db.syncQueue.update(entry.id, {
          synced: 1,
        });
      }
    }
  );
}

async function resolveForeignKey(entity, localId) {
  if (localId == null) return null;

  return getRemoteId(entity, localId);
}

async function upsertRemote(table, payload) {
  const { data, error } = await supabase
    .from(table)
    .upsert(payload, {
      onConflict: "device_id,local_id",
    })
    .select()
    .single();

  if (error) throw error;

  return data;
}

// --------------------------------------------------
// RECOVER LEGITIMATE INVENTORY WITHOUT QUEUE ENTRIES
// --------------------------------------------------

async function ensureUnmappedInventoryQueued() {
  const records = await db.inventory.toArray();

  for (const record of records) {
    if (!validLocalId(record.id)) continue;

    // Explicitly exclude seeded demo inventory.
    if (record.isDemo === true) continue;

    const mapping = await getRemoteMapping(
      "inventory",
      record.id
    );

    if (mapping?.remoteId) continue;

    // Do not create another queue entry if one is pending.
    if (await hasPendingChange("inventory", record.id)) {
      continue;
    }

    await db.syncQueue.add({
      entity: "inventory",
      operation: "create",
      recordId: Number(record.id),
      createdAt: new Date(),
      synced: 0,
    });
  }
}

// --------------------------------------------------
// PUSH: INVENTORY
// --------------------------------------------------

async function uploadInventory(record, deviceId) {
  const mapping = await getRemoteMapping(
    "inventory",
    record.id
  );

  const remote = await upsertRemote("inventory", {
    device_id: mapping?.remoteDeviceId || deviceId,
    local_id: mapping?.remoteLocalId ?? record.id,
    facility_id: record.facilityId,
    name: record.name,
    category: record.category ?? null,
    quantity: Number(record.quantity ?? 0),
    minimum: Number(record.minimum ?? 0),
    expiry_date: record.expiryDate || null,
    updated_at: toIso(record.updatedAt),
  });

  await saveMapping("inventory", record.id, remote);
}

// --------------------------------------------------
// PUSH: RESOURCE REQUESTS
// --------------------------------------------------

async function uploadRequest(record, deviceId, userId) {
  const mapping = await getRemoteMapping(
    "resourceRequest",
    record.id
  );

  const remote = await upsertRemote("resource_requests", {
    device_id: mapping?.remoteDeviceId || deviceId,
    local_id: mapping?.remoteLocalId ?? record.id,
    facility_id: record.facilityId,
    item_name: record.itemName,
    quantity: Number(record.quantity),
    notes: record.notes ?? null,
    status: record.status || "Pending",
    requested_by: userId,
    created_at: toIso(record.createdAt),
    updated_at: toIso(record.updatedAt || record.createdAt),
  });

  await saveMapping("resourceRequest", record.id, remote);
}

// --------------------------------------------------
// PUSH: TRANSFERS
// --------------------------------------------------

async function uploadTransfer(record, deviceId, userId) {
  if (!validLocalId(record.itemId)) {
    throw new Error(
      "Transfer has an invalid source inventory ID."
    );
  }

  const sourceItem = await db.inventory.get(
    Number(record.itemId)
  );

  if (!sourceItem) {
    throw new Error(
      "Transfer source inventory record was not found locally."
    );
  }

  let destinationItem = null;

  if (record.destinationItemId != null) {
    if (!validLocalId(record.destinationItemId)) {
      throw new Error(
        "Transfer has an invalid destination inventory ID."
      );
    }

    destinationItem = await db.inventory.get(
      Number(record.destinationItemId)
    );

    if (!destinationItem) {
      throw new Error(
        "Transfer destination inventory record was not found locally."
      );
    }
  }

  // Exclude demo transfers before checking remote dependencies.
  if (
    sourceItem.isDemo === true ||
    destinationItem?.isDemo === true
  ) {
    return "ignored";
  }

  const itemId = await resolveForeignKey(
    "inventory",
    record.itemId
  );

  const destinationItemId = await resolveForeignKey(
    "inventory",
    record.destinationItemId
  );

  const requestId = await resolveForeignKey(
    "resourceRequest",
    record.requestId
  );

  if (!itemId || !requestId) {
    throw new Error(
      "Transfer is waiting for its inventory item or request to sync."
    );
  }

  if (
    record.destinationItemId != null &&
    !destinationItemId
  ) {
    throw new Error(
      "Transfer is waiting for its destination inventory item to sync."
    );
  }

  const mapping = await getRemoteMapping(
    "transfer",
    record.id
  );

  const remote = await upsertRemote("transfers", {
    device_id: mapping?.remoteDeviceId || deviceId,
    local_id: mapping?.remoteLocalId ?? record.id,
    item_id: itemId,
    destination_item_id: destinationItemId,
    request_id: requestId,
    from_facility_id: record.fromFacilityId,
    to_facility_id: record.toFacilityId,
    quantity: Number(record.quantity),
    status: record.status || "Completed",
    created_by: userId,
    created_at: toIso(record.createdAt),
  });

  await saveMapping("transfer", record.id, remote);
}

// --------------------------------------------------
// PUSH: STOCK MOVEMENTS
// --------------------------------------------------

async function uploadMovement(record, deviceId, userId) {
  let item = null;

  if (record.itemId != null) {
    if (!validLocalId(record.itemId)) {
      throw new Error(
        "Stock movement has an invalid inventory ID."
      );
    }

    item = await db.inventory.get(
      Number(record.itemId)
    );

    if (!item) {
      throw new Error(
        "Stock movement inventory record was not found locally."
      );
    }

    // Exclude movements belonging to demo inventory.
    if (item.isDemo === true) {
      return "ignored";
    }
  }

  const itemId = await resolveForeignKey(
    "inventory",
    record.itemId
  );

  if (record.itemId != null && !itemId) {
    throw new Error(
      "Stock movement is waiting for its inventory item to sync."
    );
  }

  let transferId = null;

  if (record.transferId != null) {
    if (!validLocalId(record.transferId)) {
      throw new Error(
        "Stock movement has an invalid transfer ID."
      );
    }

    const localTransfer = await db.transfers.get(
      Number(record.transferId)
    );

    if (!localTransfer) {
      throw new Error(
        "Stock movement transfer record was not found locally."
      );
    }

    const source = validLocalId(localTransfer.itemId)
      ? await db.inventory.get(Number(localTransfer.itemId))
      : null;

    const destination = validLocalId(
      localTransfer.destinationItemId
    )
      ? await db.inventory.get(
          Number(localTransfer.destinationItemId)
        )
      : null;

    if (localTransfer.itemId != null && !source) {
      throw new Error(
        "The linked transfer's source inventory record is missing."
      );
    }

    if (
      localTransfer.destinationItemId != null &&
      !destination
    ) {
      throw new Error(
        "The linked transfer's destination inventory record is missing."
      );
    }

    // Preserve this legitimate movement while excluding its
    // associated transfer if that transfer involves demo stock.
    if (
      source?.isDemo === true ||
      destination?.isDemo === true
    ) {
      transferId = null;
    } else {
      transferId = await resolveForeignKey(
        "transfer",
        record.transferId
      );

      if (!transferId) {
        throw new Error(
          "Stock movement is waiting for its transfer to sync."
        );
      }
    }
  }

  const existingMapping = await getRemoteMapping(
    "stockMovement",
    record.id
  );

  if (existingMapping?.remoteId) {
    return "uploaded";
  }

  const originDeviceId =
    existingMapping?.remoteDeviceId || deviceId;

  const originLocalId =
    existingMapping?.remoteLocalId ?? record.id;

  const payload = {
    device_id: originDeviceId,
    local_id: originLocalId,
    item_id: itemId,
    facility_id: record.facilityId,
    transfer_id: transferId,
    type: record.type,
    quantity: Number(record.quantity),
    created_by: userId,
    created_at: toIso(record.createdAt),
  };

  // Stock movements are append-only in Supabase.
  // Never update or upsert them.
  const { data, error } = await supabase
    .from("stock_movements")
    .insert(payload)
    .select()
    .single();

  if (error) {
    // Recover if an earlier insert succeeded but its response
    // was lost before the local mapping could be saved.
    if (error.code === "23505") {
      const {
        data: existing,
        error: lookupError,
      } = await supabase
        .from("stock_movements")
        .select("*")
        .eq("device_id", originDeviceId)
        .eq("local_id", originLocalId)
        .single();

      if (lookupError) throw lookupError;

      await saveMapping(
        "stockMovement",
        record.id,
        existing
      );

      return "uploaded";
    }

    throw error;
  }

  await saveMapping("stockMovement", record.id, data);

  return "uploaded";
}

// --------------------------------------------------
// PUSH QUEUE
// --------------------------------------------------

async function pushEntity(entity, deviceId, userId) {
  if (entity === "inventory") {
    await ensureUnmappedInventoryQueued();
  }

  const entries = await db.syncQueue
    .where("synced")
    .equals(0)
    .filter(entry => entry.entity === entity)
    .toArray();

  // Keep malformed entries pending rather than deleting them.
  const validEntries = entries.filter(entry => {
    const valid = validLocalId(entry.recordId);

    if (!valid) {
      console.warn(
        "MediFlow: malformed sync queue entry remains pending:",
        entry
      );
    }

    return valid;
  });

  const recordIds = [
    ...new Set(
      validEntries.map(entry => Number(entry.recordId))
    ),
  ];

  for (const recordId of recordIds) {
    const recordEntries = validEntries.filter(
      entry => Number(entry.recordId) === recordId
    );

    const record = await getLocalRecord(entity, recordId);

    if (!record) {
      // Retire valid orphaned queue entries only.
      for (const entry of recordEntries) {
        await db.syncQueue.update(entry.id, {
          synced: 1,
        });
      }

      continue;
    }

    try {
      // Never upload seeded demo inventory.
      if (
        entity === "inventory" &&
        record.isDemo === true
      ) {
        for (const entry of recordEntries) {
          await db.syncQueue.update(entry.id, {
            synced: 1,
          });
        }

        continue;
      }

      const snapshot = structuredClone(record);

      let result = "uploaded";

      if (entity === "inventory") {
        await uploadInventory(snapshot, deviceId);
      } else if (entity === "resourceRequest") {
        await uploadRequest(snapshot, deviceId, userId);
      } else if (entity === "transfer") {
        result = await uploadTransfer(
          snapshot,
          deviceId,
          userId
        );
      } else if (entity === "stockMovement") {
        result = await uploadMovement(
          snapshot,
          deviceId,
          userId
        );
      }

      if (result === "ignored") {
        for (const entry of recordEntries) {
          await db.syncQueue.update(entry.id, {
            synced: 1,
          });
        }
      } else {
        await markQueueEntriesSynced(
          recordEntries,
          entity,
          recordId,
          snapshot
        );
      }
    } catch (error) {
      console.error(
        `MediFlow sync failed for ${entity} ${recordId}:`,
        error
      );

      // Failed entries remain pending for a later retry.
    }
  }
}

// --------------------------------------------------
// PULL HELPERS
// --------------------------------------------------

async function fetchAll(table) {
  const rows = [];
  const pageSize = 500;
  let start = 0;

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + pageSize - 1);

    if (error) throw error;

    rows.push(...(data || []));

    if (!data || data.length < pageSize) break;

    start += pageSize;
  }

  return rows;
}

async function findLocalIdForRemote(entity, remote) {
  const mappings = await db.syncMappings
    .where("entity")
    .equals(entity)
    .toArray();

  const match = mappings.find(
    mapping =>
      mapping.remoteId === remote.id ||
      (
        mapping.remoteDeviceId === remote.device_id &&
        mapping.remoteLocalId === remote.local_id
      )
  );

  if (match) return match.localId;

  // Preserve the original local ID on its originating device.
  const currentDeviceId = await getDeviceId();

  if (
    remote.device_id === currentDeviceId &&
    validLocalId(remote.local_id)
  ) {
    return Number(remote.local_id);
  }

  return null;
}

async function upsertPulledRecord(
  entity,
  tableName,
  remote,
  convert
) {
  const localId = await findLocalIdForRemote(
    entity,
    remote
  );

  // Never overwrite a record with pending local changes.
  if (
    localId != null &&
    await hasPendingChange(entity, localId)
  ) {
    return;
  }

  const values = convert(remote);

  let savedId;

  if (localId != null) {
    await db[tableName].put({
      ...values,
      id: Number(localId),
    });

    savedId = Number(localId);
  } else {
    savedId = await db[tableName].add(values);
  }

  await saveMapping(entity, savedId, remote);
}

// --------------------------------------------------
// PULL: INVENTORY
// --------------------------------------------------

async function pullInventory() {
  const rows = await fetchAll("inventory");

  for (const row of rows) {
    await upsertPulledRecord(
      "inventory",
      "inventory",
      row,
      remote => ({
        name: remote.name,
        category: remote.category,
        quantity: Number(remote.quantity),
        minimum: Number(remote.minimum),
        expiryDate: remote.expiry_date || null,
        facilityId: remote.facility_id,
        updatedAt: remote.updated_at
          ? new Date(remote.updated_at)
          : new Date(),
        isDemo: false,
      })
    );
  }
}

// --------------------------------------------------
// PULL: RESOURCE REQUESTS
// --------------------------------------------------

async function pullRequests() {
  const rows = await fetchAll("resource_requests");

  for (const row of rows) {
    await upsertPulledRecord(
      "resourceRequest",
      "resourceRequests",
      row,
      remote => ({
        facilityId: remote.facility_id,
        itemName: remote.item_name,
        quantity: Number(remote.quantity),
        notes: remote.notes,
        status: remote.status,
        createdAt: remote.created_at
          ? new Date(remote.created_at)
          : new Date(),
        updatedAt: remote.updated_at
          ? new Date(remote.updated_at)
          : new Date(),
      })
    );
  }
}

// --------------------------------------------------
// FOREIGN KEY MAPPING HELPERS
// --------------------------------------------------

async function findLocalIdByRemoteId(entity, remoteId) {
  if (!remoteId) return null;

  const mappings = await db.syncMappings
    .where("entity")
    .equals(entity)
    .toArray();

  return (
    mappings.find(
      mapping => mapping.remoteId === remoteId
    )?.localId ?? null
  );
}

// --------------------------------------------------
// PULL: TRANSFERS
// --------------------------------------------------

async function pullTransfers() {
  const rows = await fetchAll("transfers");

  for (const row of rows) {
    await upsertPulledRecord(
      "transfer",
      "transfers",
      row,
      remote => ({
        itemId: null,
        destinationItemId: null,
        requestId: null,
        fromFacilityId: remote.from_facility_id,
        toFacilityId: remote.to_facility_id,
        quantity: Number(remote.quantity),
        status: remote.status,
        createdAt: remote.created_at
          ? new Date(remote.created_at)
          : new Date(),
      })
    );
  }

  const localTransfers = await db.transfers.toArray();

  for (const transfer of localTransfers) {
    const mapping = await getRemoteMapping(
      "transfer",
      transfer.id
    );

    if (
      !mapping?.remoteId ||
      await hasPendingChange("transfer", transfer.id)
    ) {
      continue;
    }

    const { data: remote, error } = await supabase
      .from("transfers")
      .select("item_id,destination_item_id,request_id")
      .eq("id", mapping.remoteId)
      .single();

    if (error) throw error;

    await db.transfers.update(transfer.id, {
      itemId: await findLocalIdByRemoteId(
        "inventory",
        remote.item_id
      ),
      destinationItemId: await findLocalIdByRemoteId(
        "inventory",
        remote.destination_item_id
      ),
      requestId: await findLocalIdByRemoteId(
        "resourceRequest",
        remote.request_id
      ),
    });
  }
}

// --------------------------------------------------
// PULL: STOCK MOVEMENTS
// --------------------------------------------------

async function pullMovements() {
  const rows = await fetchAll("stock_movements");

  for (const row of rows) {
    await upsertPulledRecord(
      "stockMovement",
      "stockMovements",
      row,
      remote => ({
        itemId: null,
        facilityId: remote.facility_id,
        transferId: null,
        type: remote.type,
        quantity: Number(remote.quantity),
        createdAt: remote.created_at
          ? new Date(remote.created_at)
          : new Date(),
        synced: 1,
      })
    );
  }

  const localMovements = await db.stockMovements.toArray();

  for (const movement of localMovements) {
    const mapping = await getRemoteMapping(
      "stockMovement",
      movement.id
    );

    if (
      !mapping?.remoteId ||
      await hasPendingChange("stockMovement", movement.id)
    ) {
      continue;
    }

    const { data: remote, error } = await supabase
      .from("stock_movements")
      .select("item_id,transfer_id")
      .eq("id", mapping.remoteId)
      .single();

    if (error) throw error;

    await db.stockMovements.update(movement.id, {
      itemId: await findLocalIdByRemoteId(
        "inventory",
        remote.item_id
      ),
      transferId: await findLocalIdByRemoteId(
        "transfer",
        remote.transfer_id
      ),
      synced: 1,
    });
  }
}

// --------------------------------------------------
// COMPLETE PULL
// --------------------------------------------------

async function pullRemoteData() {
  // Dependency order matters for foreign-key resolution.
  await pullInventory();
  await pullRequests();
  await pullTransfers();
  await pullMovements();
}

// --------------------------------------------------
// MAIN SYNCHRONISATION
// --------------------------------------------------

async function performSync() {
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError) throw authError;

  if (!user) {
    return {
      skipped: true,
      reason: "No authenticated user.",
    };
  }

  const deviceId = await getDeviceId();

  // Push dependencies before records that reference them.
  for (const entity of QUEUE_ORDER) {
    await pushEntity(entity, deviceId, user.id);
  }

  // Pull remote records so other devices receive shared data.
  await pullRemoteData();

  return { synced: true };
}

// --------------------------------------------------
// PUBLIC SYNC FUNCTION
// --------------------------------------------------

export function syncNow() {
  if (syncInFlight) return syncInFlight;

  syncInFlight = performSync()
    .catch(error => {
      console.error(
        "MediFlow synchronisation error:",
        error
      );

      throw error;
    })
    .finally(() => {
      syncInFlight = null;
    });

  return syncInFlight;
}