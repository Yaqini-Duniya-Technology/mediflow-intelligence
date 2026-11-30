import { useLiveQuery } from "dexie-react-hooks";
import { ArrowDownToLine, ArrowUpFromLine, History } from "lucide-react";
import { db } from "../offline/database";

export default function Movements() {
  const movements = useLiveQuery(
    () => db.stockMovements.orderBy("createdAt").reverse().toArray(),
    []
  ) || [];

  const items = useLiveQuery(() => db.inventory.toArray(), []) || [];

  const itemMap = new Map(items.map(item => [item.id, item.name]));

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-slate-400">Inventory management</p>
        <h1 className="text-3xl font-bold">Stock Movement History</h1>
        <p className="mt-1 text-sm text-slate-500">
          Track stock received and issued by your facility.
        </p>
      </div>

      <div className="rounded-2xl border bg-white">
        <div className="flex items-center gap-3 border-b p-5">
          <History className="text-blue-600" />
          <div>
            <h2 className="font-bold">Recent movements</h2>
            <p className="text-xs text-slate-400">
              {movements.length} recorded movements
            </p>
          </div>
        </div>

        {movements.length === 0 ? (
          <div className="p-10 text-center">
            <History className="mx-auto mb-3 text-slate-300" size={32} />
            <p className="font-medium text-slate-600">No movements yet</p>
            <p className="mt-1 text-sm text-slate-400">
              Use the receive or issue buttons in Inventory to record activity.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {movements.map(movement => (
              <div key={movement.id} className="flex items-center justify-between gap-4 p-5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className={`rounded-xl p-3 ${
                    movement.type === "received"
                      ? "bg-green-50 text-green-600"
                      : "bg-amber-50 text-amber-600"
                  }`}>
                    {movement.type === "received"
                      ? <ArrowDownToLine size={20} />
                      : <ArrowUpFromLine size={20} />}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {itemMap.get(movement.itemId) || "Unknown item"}
                    </p>
                    <p className="text-xs capitalize text-slate-400">
                      {movement.type} · {new Date(movement.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>

                <span className={`shrink-0 font-bold ${
                  movement.type === "received" ? "text-green-600" : "text-amber-600"
                }`}>
                  {movement.type === "received" ? "+" : "-"}{movement.quantity}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
