
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import {
  Search,
  Plus,
  Package,
  ArrowDownToLine,
  ArrowUpFromLine,
  X,
  CalendarClock,
} from "lucide-react";
import { db, seedInventory } from "../offline/database";

// Initialize facilities before inventory.
// This ensures inventory records receive valid local facility IDs.
async function seedFacilities() {
  const count = await db.facilities.count();

  if (count === 0) {
    await db.facilities.bulkAdd([
      {
        name: "Central General Hospital",
        region: "Kano",
        type: "General Hospital",
      },
      {
        name: "Northside Primary Health Centre",
        region: "Kano",
        type: "Primary Health Centre",
      },
      {
        name: "City Medical Centre",
        region: "Kaduna",
        type: "Medical Centre",
      },
    ]);
  }
}

async function initializeInventory() {
  await seedFacilities();
  await seedInventory();
}

initializeInventory().catch((error) => {
  console.error("Inventory initialization failed:", error);
});

function getStatus(item) {
  if (item.quantity <= item.minimum * 0.5) return "Critical";
  if (item.quantity <= item.minimum) return "Low Stock";

  return "Healthy";
}

function getExpiryStatus(item) {
  if (!item.expiryDate) return "Not specified";

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const expiry = new Date(`${item.expiryDate}T00:00:00`);

  if (Number.isNaN(expiry.getTime())) return "Not specified";
  if (expiry < today) return "Expired";

  const daysRemaining = Math.ceil(
    (expiry - today) / (1000 * 60 * 60 * 24)
  );

  if (daysRemaining <= 90) return "Expiring soon";

  return "Valid";
}

function formatExpiryDate(date) {
  if (!date) return "—";

  const parsed = new Date(`${date}T00:00:00`);

  if (Number.isNaN(parsed.getTime())) return "—";

  return parsed.toLocaleDateString();
}

export default function Inventory() {
  const items = useLiveQuery(
    () => db.inventory.toArray(),
    []
  ) || [];

  const facilities = useLiveQuery(
    () => db.facilities.toArray(),
    []
  ) || [];

  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState({
    name: "",
    facilityId: "1",
    category: "Medication",
    quantity: "",
    minimum: "",
    expiryDate: "",
  });

  const filteredItems = items.filter((item) => {
    const searchTerm = search.toLowerCase();

    return (
      (item.name || "").toLowerCase().includes(searchTerm) ||
      (item.category || "").toLowerCase().includes(searchTerm)
    );
  });

  const totalUnits = items.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  const lowStock = items.filter(
    (item) => getStatus(item) !== "Healthy"
  ).length;

  const expiryAttention = items.filter((item) => {
    const status = getExpiryStatus(item);

    return status === "Expired" || status === "Expiring soon";
  }).length;

  async function addItem(e) {
    e.preventDefault();

    const quantity = Number(form.quantity);
    const minimum = Number(form.minimum);
    const facilityId = Number(form.facilityId);

    if (
      !form.name.trim() ||
      !Number.isFinite(quantity) ||
      !Number.isFinite(minimum) ||
      quantity < 0 ||
      minimum < 0 ||
      !Number.isInteger(facilityId) ||
      facilityId <= 0
    ) {
      return;
    }

    const selectedFacility = facilities.find(
      (facility) => facility.id === facilityId
    );

    if (!selectedFacility) {
      alert("Please select a valid facility.");
      return;
    }

    try {
      await db.transaction(
        "rw",
        db.inventory,
        db.stockMovements,
        db.syncQueue,
        async () => {
          const now = new Date();

          // Create the inventory record locally.
          const itemId = await db.inventory.add({
            name: form.name.trim(),
            facilityId,
            category: form.category,
            quantity,
            minimum,
            expiryDate: form.expiryDate || null,
            updatedAt: now,
            isDemo: false,
          });

          // Queue the inventory record for synchronization.
          await db.syncQueue.add({
            entity: "inventory",
            operation: "create",
            recordId: itemId,
            createdAt: now,
            synced: 0,
          });

          // Record the initial stock receipt.
          if (quantity > 0) {
            const movementId = await db.stockMovements.add({
              itemId,
              facilityId,
              type: "received",
              quantity,
              createdAt: now,
              synced: 0,
            });

            await db.syncQueue.add({
              entity: "stockMovement",
              operation: "create",
              recordId: movementId,
              createdAt: now,
              synced: 0,
            });
          }
        }
      );

      setForm({
        name: "",
        facilityId: String(facilities[0]?.id || "1"),
        category: "Medication",
        quantity: "",
        minimum: "",
        expiryDate: "",
      });

      setShowForm(false);
    } catch (error) {
      console.error("Failed to add inventory item:", error);
      alert("Could not save the inventory item. Please try again.");
    }
  }

  async function adjustStock(item, amount) {
    const currentQuantity = Number(item.quantity || 0);
    const newQuantity = Math.max(0, currentQuantity + amount);
    const actualChange = newQuantity - currentQuantity;

    if (actualChange === 0) return;

    const movementType =
      actualChange > 0 ? "received" : "issued";

    try {
      await db.transaction(
        "rw",
        db.inventory,
        db.stockMovements,
        db.syncQueue,
        async () => {
          const now = new Date();

          // Update the local inventory quantity.
          await db.inventory.update(item.id, {
            quantity: newQuantity,
            updatedAt: now,
          });

          // Queue the inventory update.
          await db.syncQueue.add({
            entity: "inventory",
            operation: "update",
            recordId: item.id,
            createdAt: now,
            synced: 0,
          });

          // Create a stock movement record.
          const movementId = await db.stockMovements.add({
            itemId: item.id,
            facilityId: item.facilityId,
            type: movementType,
            quantity: Math.abs(actualChange),
            createdAt: now,
            synced: 0,
          });

          // Queue the stock movement.
          await db.syncQueue.add({
            entity: "stockMovement",
            operation: "create",
            recordId: movementId,
            createdAt: now,
            synced: 0,
          });
        }
      );
    } catch (error) {
      console.error("Stock adjustment failed:", error);
      alert("Could not adjust stock. Please try again.");
    }
  }

  return (
    <div className="space-y-6">
      {/* Page heading */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-400">
            Resource management
          </p>

          <h1 className="text-3xl font-bold">
            Inventory
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Manage facility supplies, expiry dates and stock movements.
          </p>
        </div>

        <button
          onClick={() => setShowForm(true)}
          className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white"
        >
          <Plus size={18} />
          Add item
        </button>
      </div>

      {/* Inventory statistics */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-white p-5">
          <Package className="text-blue-600" />

          <p className="mt-3 text-sm text-slate-500">
            Inventory items
          </p>

          <p className="mt-1 text-2xl font-bold">
            {items.length}
          </p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <ArrowDownToLine className="text-green-600" />

          <p className="mt-3 text-sm text-slate-500">
            Total available units
          </p>

          <p className="mt-1 text-2xl font-bold">
            {totalUnits.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <ArrowUpFromLine className="text-amber-600" />

          <p className="mt-3 text-sm text-slate-500">
            Items needing restock
          </p>

          <p className="mt-1 text-2xl font-bold">
            {lowStock}
          </p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <CalendarClock className="text-red-600" />

          <p className="mt-3 text-sm text-slate-500">
            Expired or expiring soon
          </p>

          <p className="mt-1 text-2xl font-bold">
            {expiryAttention}
          </p>
        </div>
      </div>

      {/* Inventory table */}
      <div className="rounded-2xl border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b p-5">
          <div>
            <h2 className="font-bold">
              Stock records
            </h2>

            <p className="mt-1 text-xs text-slate-400">
              Stored locally on this device
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="absolute left-3 top-3 text-slate-400"
              size={17}
            />

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search inventory..."
              className="w-full rounded-xl border py-2.5 pl-10 pr-3 text-sm outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-4">Item</th>
                <th className="px-5 py-4">Facility</th>
                <th className="px-5 py-4">Category</th>
                <th className="px-5 py-4">Quantity</th>
                <th className="px-5 py-4">Minimum</th>
                <th className="px-5 py-4">Stock status</th>
                <th className="px-5 py-4">Expiry date</th>
                <th className="px-5 py-4">Expiry status</th>
                <th className="px-5 py-4">Adjust stock</th>
              </tr>
            </thead>

            <tbody className="divide-y">
              {filteredItems.map((item) => {
                const status = getStatus(item);
                const expiryStatus = getExpiryStatus(item);

                return (
                  <tr key={item.id}>
                    <td className="px-5 py-4 font-semibold">
                      {item.name}
                    </td>

                    <td className="px-5 py-4 text-slate-500">
                      {facilities.find(
                        (facility) => facility.id === item.facilityId
                      )?.name || "Unknown facility"}
                    </td>

                    <td className="px-5 py-4 text-slate-500">
                      {item.category}
                    </td>

                    <td className="px-5 py-4 font-semibold">
                      {item.quantity}
                    </td>

                    <td className="px-5 py-4">
                      {item.minimum}
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          status === "Critical"
                            ? "bg-red-50 text-red-700"
                            : status === "Low Stock"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-green-50 text-green-700"
                        }`}
                      >
                        {status}
                      </span>
                    </td>

                    <td className="px-5 py-4 text-slate-500">
                      {formatExpiryDate(item.expiryDate)}
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          expiryStatus === "Expired"
                            ? "bg-red-50 text-red-700"
                            : expiryStatus === "Expiring soon"
                              ? "bg-amber-50 text-amber-700"
                              : expiryStatus === "Valid"
                                ? "bg-green-50 text-green-700"
                                : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {expiryStatus}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex gap-2">
                        <button
                          onClick={() => adjustStock(item, 10)}
                          title="Receive 10 units"
                          className="rounded-lg bg-green-50 p-2 text-green-700"
                        >
                          <Plus size={16} />
                        </button>

                        <button
                          onClick={() => adjustStock(item, -10)}
                          title="Issue 10 units"
                          disabled={item.quantity === 0}
                          className="rounded-lg bg-amber-50 p-2 text-amber-700 disabled:opacity-40"
                        >
                          <ArrowUpFromLine size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredItems.length === 0 && (
                <tr>
                  <td
                    colSpan="9"
                    className="p-8 text-center text-slate-400"
                  >
                    No matching items.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add inventory modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4">
          <form
            onSubmit={addItem}
            className="my-8 w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">
                Add inventory item
              </h2>

              <button
                type="button"
                onClick={() => setShowForm(false)}
              >
                <X />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Item name
              </label>

              <input
                required
                value={form.name}
                onChange={(e) =>
                  setForm({ ...form, name: e.target.value })
                }
                className="w-full rounded-xl border p-3 text-sm"
                placeholder="e.g. Paracetamol 500mg"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Facility
              </label>

              <select
                required
                value={form.facilityId}
                onChange={(e) =>
                  setForm({ ...form, facilityId: e.target.value })
                }
                className="w-full rounded-xl border p-3 text-sm"
              >
                <option value="">
                  Select facility
                </option>

                {facilities.map((facility) => (
                  <option
                    key={facility.id}
                    value={facility.id}
                  >
                    {facility.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Category
              </label>

              <select
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value })
                }
                className="w-full rounded-xl border p-3 text-sm"
              >
                <option>Medication</option>
                <option>PPE</option>
                <option>Medical Equipment</option>
                <option>Diagnostics</option>
                <option>Other</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Quantity
                </label>

                <input
                  required
                  min="0"
                  type="number"
                  value={form.quantity}
                  onChange={(e) =>
                    setForm({ ...form, quantity: e.target.value })
                  }
                  className="w-full rounded-xl border p-3 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Minimum stock
                </label>

                <input
                  required
                  min="0"
                  type="number"
                  value={form.minimum}
                  onChange={(e) =>
                    setForm({ ...form, minimum: e.target.value })
                  }
                  className="w-full rounded-xl border p-3 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Expiry date (optional)
              </label>

              <input
                type="date"
                value={form.expiryDate}
                onChange={(e) =>
                  setForm({ ...form, expiryDate: e.target.value })
                }
                className="w-full rounded-xl border p-3 text-sm"
              />

              <p className="mt-1 text-xs text-slate-400">
                Enter the expiry date for medicines and other
                time-sensitive supplies.
              </p>
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-blue-600 p-3 font-semibold text-white"
            >
              Save inventory item
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
