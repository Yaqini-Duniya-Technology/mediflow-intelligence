
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../offline/database";
import {
  Truck,
  Plus,
  CheckCircle,
  PackageCheck,
  X,
} from "lucide-react";

const demoFacilities = [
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
];

const statusStyles = {
  Pending: "bg-amber-50 text-amber-700",
  Approved: "bg-blue-50 text-blue-700",
  Fulfilled: "bg-green-50 text-green-700",
};

export default function Coordination() {
  useEffect(() => {
    async function seedFacilities() {
      await db.transaction("rw", db.facilities, async () => {
        const count = await db.facilities.count();

        if (count === 0) {
          await db.facilities.bulkAdd(demoFacilities);
        }
      });
    }

    seedFacilities().catch(console.error);
  }, []);

  const facilities =
    useLiveQuery(() => db.facilities.toArray(), []) || [];

  const inventory =
    useLiveQuery(() => db.inventory.toArray(), []) || [];

  const requests =
    useLiveQuery(
      () => db.resourceRequests.orderBy("createdAt").reverse().toArray(),
      []
    ) || [];

  const transfers =
    useLiveQuery(
      () => db.transfers.orderBy("createdAt").reverse().toArray(),
      []
    ) || [];

  const [showForm, setShowForm] = useState(false);
  const [transferRequest, setTransferRequest] = useState(null);
  const [sourceFacilityId, setSourceFacilityId] = useState("");
  const [transferError, setTransferError] = useState("");
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    facilityId: "",
    itemName: "",
    quantity: "",
    notes: "",
  });

  async function submitRequest(e) {
    e.preventDefault();

    const quantity = Number(form.quantity);

    if (
      !form.facilityId ||
      !form.itemName.trim() ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      return;
    }

    await db.transaction(
      "rw",
      db.resourceRequests,
      db.syncQueue,
      async () => {
        const now = new Date();

        const requestId = await db.resourceRequests.add({
          facilityId: Number(form.facilityId),
          itemName: form.itemName.trim(),
          quantity,
          notes: form.notes.trim(),
          status: "Pending",
          createdAt: now,
        });

        await db.syncQueue.add({
          entity: "resourceRequest",
          operation: "create",
          recordId: requestId,
          createdAt: now,
          synced: 0,
        });
      }
    );

    setForm({
      facilityId: "",
      itemName: "",
      quantity: "",
      notes: "",
    });

    setShowForm(false);
  }

  async function approveRequest(request) {
    await db.transaction(
      "rw",
      db.resourceRequests,
      db.syncQueue,
      async () => {
        const current = await db.resourceRequests.get(request.id);

        if (!current || current.status !== "Pending") {
          throw new Error("This request is no longer pending.");
        }

        const now = new Date();

        await db.resourceRequests.update(request.id, {
          status: "Approved",
        });

        await db.syncQueue.add({
          entity: "resourceRequest",
          operation: "update",
          recordId: request.id,
          createdAt: now,
          synced: 0,
        });
      }
    );
  }

  function openTransfer(request) {
    setTransferRequest(request);
    setSourceFacilityId("");
    setTransferError("");
  }

  const matchingSourceStock =
    transferRequest && sourceFacilityId
      ? inventory.find(
          (item) =>
            item.facilityId === Number(sourceFacilityId) &&
            item.name.trim().toLowerCase() ===
              transferRequest.itemName.trim().toLowerCase()
        )
      : null;

  async function completeTransfer(e) {
    e.preventDefault();

    if (!transferRequest || !sourceFacilityId) {
      setTransferError("Select a supplying facility.");
      return;
    }

    const sourceId = Number(sourceFacilityId);
    const quantity = Number(transferRequest.quantity);
    const destinationId = Number(transferRequest.facilityId);

    if (
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      setTransferError("The requested quantity is invalid.");
      return;
    }

    if (sourceId === destinationId) {
      setTransferError(
        "The supplying facility must differ from the requesting facility."
      );
      return;
    }

    setBusy(true);
    setTransferError("");

    try {
      await db.transaction(
        "rw",
        db.inventory,
        db.stockMovements,
        db.transfers,
        db.resourceRequests,
        db.syncQueue,
        async () => {
          const currentRequest =
            await db.resourceRequests.get(transferRequest.id);

          if (
            !currentRequest ||
            currentRequest.status !== "Approved"
          ) {
            throw new Error(
              "This request is no longer approved."
            );
          }

          const normalizedName =
            currentRequest.itemName.trim().toLowerCase();

          const sourceItem = await db.inventory
            .filter(
              (item) =>
                item.facilityId === sourceId &&
                item.name.trim().toLowerCase() === normalizedName
            )
            .first();

          if (!sourceItem) {
            throw new Error(
              "The supplying facility does not have this inventory item."
            );
          }

          if (sourceItem.quantity < quantity) {
            throw new Error(
              `Insufficient stock. Available: ${sourceItem.quantity}; requested: ${quantity}.`
            );
          }

          const destinationItem = await db.inventory
            .filter(
              (item) =>
                item.facilityId === destinationId &&
                item.name.trim().toLowerCase() === normalizedName &&
                item.category === sourceItem.category
            )
            .first();

          const now = new Date();
          const newSourceQuantity =
            sourceItem.quantity - quantity;

          let destinationItemId;

          // Update the supplying facility's inventory.
          await db.inventory.update(sourceItem.id, {
            quantity: newSourceQuantity,
            updatedAt: now,
          });

          // Update or create the receiving facility's inventory.
          if (destinationItem) {
            destinationItemId = destinationItem.id;

            await db.inventory.update(destinationItem.id, {
              quantity: destinationItem.quantity + quantity,
              updatedAt: now,
            });
          } else {
            destinationItemId = await db.inventory.add({
              name: sourceItem.name,
              category: sourceItem.category,
              quantity,
              minimum: sourceItem.minimum,
              facilityId: destinationId,
              updatedAt: now,
            });
          }

          // Create the transfer record.
          const transferId = await db.transfers.add({
            itemId: sourceItem.id,
            destinationItemId,
            requestId: currentRequest.id,
            fromFacilityId: sourceId,
            toFacilityId: destinationId,
            quantity,
            status: "Completed",
            createdAt: now,
          });

          // Create the outgoing stock movement.
          const issuedMovementId =
            await db.stockMovements.add({
              itemId: sourceItem.id,
              facilityId: sourceId,
              transferId,
              type: "issued",
              quantity,
              createdAt: now,
              synced: 0,
            });

          // Create the incoming stock movement.
          const receivedMovementId =
            await db.stockMovements.add({
              itemId: destinationItemId,
              facilityId: destinationId,
              transferId,
              type: "received",
              quantity,
              createdAt: now,
              synced: 0,
            });

          // Mark the request as fulfilled.
          await db.resourceRequests.update(
            currentRequest.id,
            {
              status: "Fulfilled",
            }
          );

          // Queue all records using their actual local IDs.
          await db.syncQueue.bulkAdd([
            {
              entity: "inventory",
              operation: "update",
              recordId: sourceItem.id,
              createdAt: now,
              synced: 0,
            },
            {
              entity: "inventory",
              operation: destinationItem
                ? "update"
                : "create",
              recordId: destinationItemId,
              createdAt: now,
              synced: 0,
            },
            {
              entity: "transfer",
              operation: "create",
              recordId: transferId,
              createdAt: now,
              synced: 0,
            },
            {
              entity: "stockMovement",
              operation: "create",
              recordId: issuedMovementId,
              createdAt: now,
              synced: 0,
            },
            {
              entity: "stockMovement",
              operation: "create",
              recordId: receivedMovementId,
              createdAt: now,
              synced: 0,
            },
            {
              entity: "resourceRequest",
              operation: "update",
              recordId: currentRequest.id,
              createdAt: now,
              synced: 0,
            },
          ]);
        }
      );

      setTransferRequest(null);
      setSourceFacilityId("");
      setTransferError("");
    } catch (error) {
      setTransferError(
        error.message ||
          "The transfer could not be completed."
      );
    } finally {
      setBusy(false);
    }
  }

  const pending = requests.filter(
    (r) => r.status === "Pending"
  ).length;

  const approved = requests.filter(
    (r) => r.status === "Approved"
  ).length;

  const fulfilled = requests.filter(
    (r) => r.status === "Fulfilled"
  ).length;

  function facilityName(id) {
    return (
      facilities.find((f) => f.id === id)?.name ||
      "Unknown facility"
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-400">
            Inter-facility resource management
          </p>

          <h1 className="text-3xl font-bold">
            Resource Coordination
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Manage supply requests and stock transfers between healthcare facilities.
          </p>
        </div>

        <button
          onClick={() => setShowForm(true)}
          className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white"
        >
          <Plus size={18} /> New request
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          {
            label: "Pending requests",
            value: pending,
            icon: Truck,
            color: "text-amber-600",
          },
          {
            label: "Approved requests",
            value: approved,
            icon: CheckCircle,
            color: "text-blue-600",
          },
          {
            label: "Fulfilled requests",
            value: fulfilled,
            icon: PackageCheck,
            color: "text-green-600",
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border bg-white p-5"
          >
            <card.icon
              className={card.color}
              size={22}
            />

            <p className="mt-3 text-sm text-slate-500">
              {card.label}
            </p>

            <p className="mt-1 text-2xl font-bold">
              {card.value}
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border bg-white">
        <div className="border-b p-5">
          <h2 className="font-bold">
            Facility requests
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            {requests.length} total requests recorded on this device
          </p>
        </div>

        {requests.length === 0 ? (
          <div className="p-12 text-center">
            <Truck
              className="mx-auto mb-3 text-slate-300"
              size={36}
            />

            <p className="font-semibold text-slate-600">
              No resource requests yet
            </p>

            <p className="mt-1 text-sm text-slate-400">
              Create a request to begin coordinating supplies.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {requests.map((request) => (
              <div
                key={request.id}
                className="flex flex-wrap items-center justify-between gap-4 p-5"
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {request.itemName}
                  </p>

                  <p className="mt-1 text-sm text-slate-500">
                    {facilityName(request.facilityId)} · Quantity:{" "}
                    {request.quantity}
                  </p>

                  {request.notes && (
                    <p className="mt-1 text-xs text-slate-400">
                      {request.notes}
                    </p>
                  )}

                  <p className="mt-1 text-xs text-slate-400">
                    {new Date(
                      request.createdAt
                    ).toLocaleString()}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      statusStyles[request.status] ||
                      "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {request.status}
                  </span>

                  {request.status === "Pending" && (
                    <button
                      onClick={() =>
                        approveRequest(request).catch(
                          (error) => alert(error.message)
                        )
                      }
                      className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700"
                    >
                      Approve
                    </button>
                  )}

                  {request.status === "Approved" && (
                    <button
                      onClick={() => openTransfer(request)}
                      className="rounded-lg bg-green-50 px-3 py-2 text-xs font-semibold text-green-700"
                    >
                      Transfer stock
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border bg-white">
        <div className="border-b p-5">
          <h2 className="font-bold">
            Transfer history
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            {transfers.length} completed transfers recorded on this device
          </p>
        </div>

        {transfers.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">
            No completed transfers yet.
          </p>
        ) : (
          <div className="divide-y">
            {transfers.map((transfer) => (
              <div
                key={transfer.id}
                className="flex flex-wrap justify-between gap-3 p-5"
              >
                <div>
                  <p className="font-semibold">
                    {inventory.find(
                      (item) => item.id === transfer.itemId
                    )?.name || "Inventory item"}
                  </p>

                  <p className="mt-1 text-sm text-slate-500">
                    {facilityName(transfer.fromFacilityId)} →{" "}
                    {facilityName(transfer.toFacilityId)}
                  </p>
                </div>

                <div className="text-right">
                  <p className="font-semibold">
                    {transfer.quantity} units
                  </p>

                  <p className="text-xs text-green-700">
                    {transfer.status}
                  </p>

                  <p className="text-xs text-slate-400">
                    {new Date(
                      transfer.createdAt
                    ).toLocaleString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={submitRequest}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-xl font-bold">
              Create resource request
            </h2>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Requesting facility
              </label>

              <select
                required
                value={form.facilityId}
                onChange={(e) =>
                  setForm({
                    ...form,
                    facilityId: e.target.value,
                  })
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
                Supply or medication
              </label>

              <input
                required
                value={form.itemName}
                onChange={(e) =>
                  setForm({
                    ...form,
                    itemName: e.target.value,
                  })
                }
                placeholder="e.g. Paracetamol 500mg"
                className="w-full rounded-xl border p-3 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Quantity requested
              </label>

              <input
                required
                min="1"
                step="1"
                type="number"
                value={form.quantity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    quantity: e.target.value,
                  })
                }
                className="w-full rounded-xl border p-3 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Reason or notes
              </label>

              <textarea
                value={form.notes}
                onChange={(e) =>
                  setForm({
                    ...form,
                    notes: e.target.value,
                  })
                }
                placeholder="Optional explanation..."
                className="w-full rounded-xl border p-3 text-sm"
                rows="3"
              />
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="w-full rounded-xl border p-3 text-sm font-semibold"
              >
                Cancel
              </button>

              <button
                type="submit"
                className="w-full rounded-xl bg-blue-600 p-3 text-sm font-semibold text-white"
              >
                Submit request
              </button>
            </div>
          </form>
        </div>
      )}

      {transferRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={completeTransfer}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">
                Transfer stock
              </h2>

              <button
                type="button"
                onClick={() => setTransferRequest(null)}
              >
                <X />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 p-4 text-sm">
              <p>
                <strong>Item:</strong>{" "}
                {transferRequest.itemName}
              </p>

              <p>
                <strong>Quantity:</strong>{" "}
                {transferRequest.quantity}
              </p>

              <p>
                <strong>Receiving facility:</strong>{" "}
                {facilityName(transferRequest.facilityId)}
              </p>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Supplying facility
              </label>

              <select
                required
                value={sourceFacilityId}
                onChange={(e) =>
                  setSourceFacilityId(e.target.value)
                }
                className="w-full rounded-xl border p-3 text-sm"
              >
                <option value="">
                  Select supplying facility
                </option>

                {facilities
                  .filter(
                    (f) =>
                      f.id !== transferRequest.facilityId
                  )
                  .map((facility) => (
                    <option
                      key={facility.id}
                      value={facility.id}
                    >
                      {facility.name}
                    </option>
                  ))}
              </select>
            </div>

            {sourceFacilityId && (
              <div className="rounded-xl bg-slate-50 p-3 text-sm">
                {matchingSourceStock ? (
                  <p>
                    Available stock:{" "}
                    <strong>
                      {matchingSourceStock.quantity}
                    </strong>{" "}
                    units
                  </p>
                ) : (
                  <p className="text-amber-700">
                    This facility has no matching inventory record for this item.
                  </p>
                )}
              </div>
            )}

            {transferError && (
              <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
                {transferError}
              </p>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setTransferRequest(null)}
                className="w-full rounded-xl border p-3 text-sm font-semibold"
                disabled={busy}
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={
                  busy ||
                  !matchingSourceStock ||
                  matchingSourceStock.quantity <
                    transferRequest.quantity
                }
                className="w-full rounded-xl bg-green-600 p-3 text-sm font-semibold text-white disabled:opacity-40"
              >
                {busy ? "Processing..." : "Confirm transfer"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
