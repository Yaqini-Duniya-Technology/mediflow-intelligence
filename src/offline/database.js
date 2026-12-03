import Dexie from "dexie";

export const db = new Dexie("MediFlowDB");

db.version(4).stores({
  inventory: "++id, name, category, quantity, minimum, updatedAt, facilityId",
  stockMovements: "++id, itemId, type, quantity, createdAt, synced",
  syncQueue: "++id, entity, operation, createdAt, synced",
  facilities: "++id, name, region, type",
  resourceRequests: "++id, facilityId, itemName, quantity, status, createdAt",
  transfers: "++id, itemId, destinationItemId, requestId, fromFacilityId, toFacilityId, quantity, status, createdAt",
}).upgrade(async tx => {
  const firstFacility = await tx.table("facilities").orderBy("id").first();

  if (firstFacility) {
    await tx.table("inventory").toCollection().modify(item => {
      if (item.facilityId == null) {
        item.facilityId = firstFacility.id;
      }
    });
  }
});

db.version(5).stores({
  inventory: "++id, name, category, quantity, minimum, updatedAt, facilityId",
  stockMovements: "++id, itemId, type, quantity, createdAt, synced, facilityId",
  syncQueue: "++id, entity, operation, recordId, operationId, createdAt, synced",
  facilities: "++id, name, region, type",
  resourceRequests: "++id, facilityId, itemName, quantity, status, createdAt",
  transfers: "++id, itemId, destinationItemId, requestId, fromFacilityId, toFacilityId, quantity, status, createdAt",
  syncMappings: "++id, [entity+localId], entity, localId, remoteId",
  device: "key",
}).upgrade(async tx => {
  const firstFacility = await tx.table("facilities").orderBy("id").first();

  if (firstFacility) {
    await tx.table("inventory").toCollection().modify(item => {
      if (item.facilityId == null) {
        item.facilityId = firstFacility.id;
      }
    });

    await tx.table("stockMovements").toCollection().modify(movement => {
      if (movement.facilityId == null && movement.itemId != null) {
        movement.facilityId = firstFacility.id;
      }
    });
  }
});

function createUuid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  throw new Error(
    "Secure UUID generation is unavailable in this browser."
  );
}

export async function getDeviceId() {
  const existing = await db.device.get("deviceId");

  if (existing?.value) {
    return existing.value;
  }

  const deviceId = createUuid();

  await db.device.put({
    key: "deviceId",
    value: deviceId,
  });

  return deviceId;
}

export async function seedInventory() {
  const demoItems = [
    {
      name: "Paracetamol 500mg",
      category: "Medication",
      quantity: 120,
      minimum: 200,
    },
    {
      name: "Surgical Gloves",
      category: "PPE",
      quantity: 850,
      minimum: 500,
    },
    {
      name: "Amoxicillin 250mg",
      category: "Medication",
      quantity: 45,
      minimum: 150,
    },
    {
      name: "Syringes 5ml",
      category: "Medical Equipment",
      quantity: 320,
      minimum: 300,
    },
    {
      name: "Malaria Rapid Test Kits",
      category: "Diagnostics",
      quantity: 78,
      minimum: 100,
    },
  ];

  const existingItems = await db.inventory.toArray();

  // Mark previously seeded demo records so the sync engine can exclude them.
  for (const demo of demoItems) {
    const existing = existingItems.find(
      item =>
        item.name === demo.name &&
        item.category === demo.category
    );

    if (existing && existing.isDemo !== true) {
      await db.inventory.update(existing.id, {
        isDemo: true,
      });
    }
  }

  // Never reseed over existing inventory.
  if (existingItems.length > 0) return;

  const firstFacility = await db.facilities.orderBy("id").first();

  if (!firstFacility) {
    throw new Error(
      "Cannot seed demo inventory: no local facility exists."
    );
  }

  const now = new Date();

  await db.inventory.bulkAdd(
    demoItems.map(item => ({
      ...item,
      facilityId: firstFacility.id,
      expiryDate: null,
      updatedAt: now,
      isDemo: true,
    }))
  );
}
