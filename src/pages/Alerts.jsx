
import { useLiveQuery } from "dexie-react-hooks";
import {
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Package,
  CalendarClock,
} from "lucide-react";
import { db } from "../offline/database";

function getStatus(item) {
  if (item.quantity <= item.minimum * 0.5) return "Critical";
  if (item.quantity <= item.minimum) return "Low Stock";
  return "Healthy";
}

function getExpiryInfo(item) {
  if (!item.expiryDate) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const expiryDate = new Date(`${item.expiryDate}T00:00:00`);

  if (Number.isNaN(expiryDate.getTime())) return null;

  const daysRemaining = Math.ceil(
    (expiryDate - today) / (1000 * 60 * 60 * 24)
  );

  if (daysRemaining < 0) {
    return {
      status: "Expired",
      daysRemaining,
      priority: 0,
      color: "bg-red-50 text-red-700",
      iconColor: "bg-red-50 text-red-600",
      description: "Remove from usable stock and review immediately.",
    };
  }

  if (daysRemaining <= 30) {
    return {
      status: "Urgent",
      daysRemaining,
      priority: 1,
      color: "bg-red-50 text-red-700",
      iconColor: "bg-red-50 text-red-600",
      description: "Expires within 30 days. Prioritize safe usage or redistribution.",
    };
  }

  if (daysRemaining <= 90) {
    return {
      status: "Upcoming",
      daysRemaining,
      priority: 2,
      color: "bg-amber-50 text-amber-700",
      iconColor: "bg-amber-50 text-amber-600",
      description: "Expires within 90 days. Monitor and plan usage.",
    };
  }

  return null;
}

function formatDate(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString();
}

export default function Alerts() {
  const items = useLiveQuery(() => db.inventory.toArray(), []) || [];

  const stockAlerts = items
    .filter((item) => getStatus(item) !== "Healthy")
    .sort(
      (a, b) =>
        a.quantity / Math.max(a.minimum, 1) -
        b.quantity / Math.max(b.minimum, 1)
    );

  const expiryAlerts = items
    .map((item) => ({
      ...item,
      expiryInfo: getExpiryInfo(item),
    }))
    .filter((item) => item.expiryInfo !== null)
    .sort(
      (a, b) =>
        a.expiryInfo.priority - b.expiryInfo.priority ||
        a.expiryInfo.daysRemaining - b.expiryInfo.daysRemaining
    );

  const critical = stockAlerts.filter(
    (item) => getStatus(item) === "Critical"
  ).length;

  const low = stockAlerts.filter(
    (item) => getStatus(item) === "Low Stock"
  ).length;

  const expired = expiryAlerts.filter(
    (item) => item.expiryInfo.status === "Expired"
  ).length;

  const urgent = expiryAlerts.filter(
    (item) => item.expiryInfo.status === "Urgent"
  ).length;

  const upcoming = expiryAlerts.filter(
    (item) => item.expiryInfo.status === "Upcoming"
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-slate-400">Inventory monitoring</p>
        <h1 className="text-3xl font-bold">Alerts & Notifications</h1>
        <p className="mt-1 text-sm text-slate-500">
          Monitor stock shortages and medicine expiry risks.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-white p-5">
          <AlertTriangle className="text-red-600" />
          <p className="mt-3 text-sm text-slate-500">Critical stock</p>
          <p className="mt-1 text-3xl font-bold">{critical}</p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <AlertCircle className="text-amber-600" />
          <p className="mt-3 text-sm text-slate-500">Low stock</p>
          <p className="mt-1 text-3xl font-bold">{low}</p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <CalendarClock className="text-red-600" />
          <p className="mt-3 text-sm text-slate-500">Expired items</p>
          <p className="mt-1 text-3xl font-bold">{expired}</p>
        </div>

        <div className="rounded-2xl border bg-white p-5">
          <CalendarClock className="text-amber-600" />
          <p className="mt-3 text-sm text-slate-500">
            Expiring within 90 days
          </p>
          <p className="mt-1 text-3xl font-bold">
            {urgent + upcoming}
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-white">
        <div className="border-b p-5">
          <h2 className="font-bold">Expiry alerts</h2>
          <p className="mt-1 text-xs text-slate-400">
            Items with expired or approaching expiry dates.
          </p>
        </div>

        {expiryAlerts.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2
              className="mx-auto text-green-500"
              size={36}
            />
            <p className="mt-3 font-semibold">
              No expiry alerts
            </p>
            <p className="mt-1 text-sm text-slate-400">
              No recorded items are expired or due to expire within 90 days.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {expiryAlerts.map((item) => {
              const info = item.expiryInfo;

              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 p-5"
                >
                  <div className="flex items-center gap-3">
                    <div className={`rounded-xl p-3 ${info.iconColor}`}>
                      <CalendarClock size={20} />
                    </div>

                    <div>
                      <p className="font-semibold">{item.name}</p>
                      <p className="text-xs text-slate-400">
                        {item.category}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Expiry: {formatDate(item.expiryDate)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-right">
                      <p className="text-sm font-semibold">
                        {item.quantity} units
                      </p>
                      <p className="text-xs text-slate-400">
                        Current stock
                      </p>
                    </div>

                    <div className="max-w-xs">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${info.color}`}
                      >
                        {info.status}
                      </span>

                      <p className="mt-2 text-xs text-slate-500">
                        {info.status === "Expired"
                          ? `${Math.abs(info.daysRemaining)} days past expiry`
                          : info.daysRemaining === 0
                            ? "Expires today"
                            : `${info.daysRemaining} days remaining`}
                      </p>
                    </div>
                  </div>

                  <p className="w-full text-xs text-slate-500">
                    {info.description}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border bg-white">
        <div className="border-b p-5">
          <h2 className="font-bold">Stock alerts</h2>
          <p className="mt-1 text-xs text-slate-400">
            Alerts update automatically when stock changes.
          </p>
        </div>

        {stockAlerts.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2
              className="mx-auto text-green-500"
              size={36}
            />
            <p className="mt-3 font-semibold">
              All stock levels are healthy
            </p>
            <p className="mt-1 text-sm text-slate-400">
              No inventory stock alerts at the moment.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {stockAlerts.map((item) => {
              const status = getStatus(item);
              const isCritical = status === "Critical";

              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 p-5"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`rounded-xl p-3 ${
                        isCritical
                          ? "bg-red-50 text-red-600"
                          : "bg-amber-50 text-amber-600"
                      }`}
                    >
                      {isCritical ? (
                        <AlertTriangle size={20} />
                      ) : (
                        <AlertCircle size={20} />
                      )}
                    </div>

                    <div>
                      <p className="font-semibold">{item.name}</p>
                      <p className="text-xs text-slate-400">
                        {item.category}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-6">
                    <div className="text-right">
                      <p className="text-sm font-semibold">
                        {item.quantity} units
                      </p>
                      <p className="text-xs text-slate-400">
                        Minimum: {item.minimum}
                      </p>
                    </div>

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        isCritical
                          ? "bg-red-50 text-red-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {status}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
        <div className="flex items-start gap-3">
          <Package className="mt-1 text-blue-600" size={20} />

          <div>
            <h3 className="font-semibold text-blue-900">
              How inventory alerts work
            </h3>

            <p className="mt-1 text-sm leading-6 text-blue-800">
              Critical stock: quantity is at or below 50% of minimum.
              Low stock: quantity is at or below minimum.
              Healthy: quantity is above minimum.
            </p>

            <p className="mt-2 text-sm leading-6 text-blue-800">
              Expired: expiry date has passed.
              Urgent: expires within 30 days.
              Upcoming: expires within 31–90 days.
            </p>

            <p className="mt-2 text-sm leading-6 text-blue-800">
              Expired medicines should be quarantined and handled
              according to facility policy. Do not issue expired stock.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
