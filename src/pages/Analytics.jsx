
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Building2,
  ClipboardList,
  Package,
  Truck,
  CalendarClock,
  CheckCircle2,
} from "lucide-react";
import { db } from "../offline/database";

function getStockStatus(item) {
  if (item.quantity <= item.minimum * 0.5) return "Critical";
  if (item.quantity <= item.minimum) return "Low Stock";
  return "Healthy";
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}

function isWithinRange(dateValue, range) {
  if (range === "all") return true;

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return false;

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - Number(range));
  cutoff.setHours(0, 0, 0, 0);

  return date >= cutoff;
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
    };
  }

  if (daysRemaining <= 30) {
    return {
      status: "Urgent",
      daysRemaining,
      priority: 1,
      color: "bg-red-50 text-red-700",
    };
  }

  if (daysRemaining <= 90) {
    return {
      status: "Upcoming",
      daysRemaining,
      priority: 2,
      color: "bg-amber-50 text-amber-700",
    };
  }

  return {
    status: "Valid",
    daysRemaining,
    priority: 3,
    color: "bg-green-50 text-green-700",
  };
}

function formatExpiryDate(date) {
  if (!date) return "Not recorded";

  const parsed = new Date(`${date}T00:00:00`);

  if (Number.isNaN(parsed.getTime())) return "Invalid date";

  return parsed.toLocaleDateString();
}

function MetricCard({ label, value, detail, icon: Icon, color = "blue" }) {
  const colors = {
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    red: "bg-red-50 text-red-600",
    green: "bg-green-50 text-green-600",
    purple: "bg-purple-50 text-purple-600",
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{label}</p>
        <div className={`rounded-xl p-2.5 ${colors[color]}`}>
          <Icon size={20} />
        </div>
      </div>
      <p className="mt-4 text-3xl font-bold text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{detail}</p>
    </div>
  );
}

export default function Analytics() {
  const [range, setRange] = useState("30");

  const data = useLiveQuery(async () => {
    const [inventory, facilities, movements, requests, transfers] =
      await Promise.all([
        db.inventory.toArray(),
        db.facilities.toArray(),
        db.stockMovements.toArray(),
        db.resourceRequests.toArray(),
        db.transfers.toArray(),
      ]);

    return { inventory, facilities, movements, requests, transfers };
  }, []);

  if (!data) {
    return (
      <div className="rounded-2xl border bg-white p-8 text-sm text-slate-500">
        Loading analytics from local records...
      </div>
    );
  }

  const { inventory, facilities, movements, requests, transfers } = data;

  const totalUnits = inventory.reduce(
    (total, item) => total + Number(item.quantity || 0),
    0
  );

  const criticalItems = inventory.filter(
    item => getStockStatus(item) === "Critical"
  );

  const lowItems = inventory.filter(
    item => getStockStatus(item) === "Low Stock"
  );

  const healthyItems = inventory.filter(
    item => getStockStatus(item) === "Healthy"
  );

  // Expiry analytics
  const expiryRecords = inventory
    .map(item => ({
      ...item,
      expiryInfo: getExpiryInfo(item),
    }))
    .filter(item => item.expiryInfo !== null);

  const expiredItems = expiryRecords.filter(
    item => item.expiryInfo.status === "Expired"
  );

  const urgentExpiryItems = expiryRecords.filter(
    item => item.expiryInfo.status === "Urgent"
  );

  const upcomingExpiryItems = expiryRecords.filter(
    item => item.expiryInfo.status === "Upcoming"
  );

  const expiredUnits = expiredItems.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  const urgentExpiryUnits = urgentExpiryItems.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  const upcomingExpiryUnits = upcomingExpiryItems.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  const expiryCoverage = inventory.length
    ? (expiryRecords.length / inventory.length) * 100
    : 0;

  const expiryRiskItems = expiryRecords
    .filter(item => item.expiryInfo.priority < 3)
    .sort(
      (a, b) =>
        a.expiryInfo.priority - b.expiryInfo.priority ||
        a.expiryInfo.daysRemaining - b.expiryInfo.daysRemaining
    );

  const filteredMovements = movements.filter(item =>
    isWithinRange(item.createdAt, range)
  );

  const filteredRequests = requests.filter(item =>
    isWithinRange(item.createdAt, range)
  );

  const filteredTransfers = transfers.filter(item =>
    isWithinRange(item.createdAt, range)
  );

  const receivedUnits = filteredMovements
    .filter(item => item.type === "received")
    .reduce((total, item) => total + Number(item.quantity || 0), 0);

  const issuedUnits = filteredMovements
    .filter(item => item.type === "issued")
    .reduce((total, item) => total + Number(item.quantity || 0), 0);

  const pendingRequests = filteredRequests.filter(
    item => item.status === "Pending"
  ).length;

  const approvedRequests = filteredRequests.filter(
    item => item.status === "Approved"
  ).length;

  const fulfilledRequests = filteredRequests.filter(
    item => item.status === "Fulfilled"
  ).length;

  const completedTransfers = filteredTransfers.filter(
    item => item.status === "Completed"
  );

  const transferredUnits = completedTransfers.reduce(
    (total, item) => total + Number(item.quantity || 0),
    0
  );

  const categoryTotals = inventory.reduce((totals, item) => {
    const category = item.category || "Uncategorised";
    totals[category] = (totals[category] || 0) + Number(item.quantity || 0);
    return totals;
  }, {});

  const categories = Object.entries(categoryTotals).sort(
    (a, b) => b[1] - a[1]
  );

  const largestCategory = Math.max(
    ...categories.map(([, quantity]) => quantity),
    1
  );

  const lastSevenDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));

    const dayMovements = filteredMovements.filter(item => {
      const movementDate = new Date(item.createdAt);
      return (
        !Number.isNaN(movementDate.getTime()) &&
        movementDate.toDateString() === date.toDateString()
      );
    });

    return {
      label: date.toLocaleDateString(undefined, { weekday: "short" }),
      received: dayMovements
        .filter(item => item.type === "received")
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      issued: dayMovements
        .filter(item => item.type === "issued")
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    };
  });

  const maxDailyMovement = Math.max(
    ...lastSevenDays.flatMap(day => [day.received, day.issued]),
    1
  );

  const facilitiesWithStock = facilities.map(facility => {
    const facilityItems = inventory.filter(
      item => Number(item.facilityId) === Number(facility.id)
    );

    const facilityExpiredUnits = facilityItems
      .filter(item => getExpiryInfo(item)?.status === "Expired")
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    const facilityExpiringUnits = facilityItems
      .filter(item => {
        const info = getExpiryInfo(item);
        return info && ["Urgent", "Upcoming"].includes(info.status);
      })
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    return {
      ...facility,
      itemCount: facilityItems.length,
      units: facilityItems.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
      ),
      attention: facilityItems.filter(
        item => getStockStatus(item) !== "Healthy"
      ).length,
      expiredUnits: facilityExpiredUnits,
      expiringUnits: facilityExpiringUnits,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-400">
            Performance and resource insights
          </p>
          <h1 className="text-3xl font-bold text-slate-900">
            Healthcare Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Live summaries calculated from MediFlow's locally stored records.
          </p>
        </div>

        <div>
          <label
            htmlFor="analytics-range"
            className="mb-1 block text-xs font-medium text-slate-500"
          >
            Activity period
          </label>
          <select
            id="analytics-range"
            value={range}
            onChange={event => setRange(event.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-blue-500"
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="all">All recorded activity</option>
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Inventory items"
          value={formatNumber(inventory.length)}
          detail={`${formatNumber(totalUnits)} total units in stock`}
          icon={Package}
          color="blue"
        />
        <MetricCard
          label="Items needing attention"
          value={formatNumber(criticalItems.length + lowItems.length)}
          detail={`${criticalItems.length} critical - ${lowItems.length} low stock`}
          icon={AlertTriangle}
          color="amber"
        />
        <MetricCard
          label="Facilities"
          value={formatNumber(facilities.length)}
          detail="Facilities recorded on this device"
          icon={Building2}
          color="purple"
        />
        <MetricCard
          label="Completed transfers"
          value={formatNumber(completedTransfers.length)}
          detail={`${formatNumber(transferredUnits)} units transferred in selected period`}
          icon={Truck}
          color="green"
        />
      </div>

      {/* Expiry analytics */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Medicine expiry and wastage monitoring
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Current inventory quantities grouped by their recorded expiry dates.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Expired stock"
            value={formatNumber(expiredUnits)}
            detail={`${expiredItems.length} inventory items past expiry`}
            icon={AlertTriangle}
            color="red"
          />

          <MetricCard
            label="Expiring within 30 days"
            value={formatNumber(urgentExpiryUnits)}
            detail={`${urgentExpiryItems.length} items requiring urgent attention`}
            icon={CalendarClock}
            color="red"
          />

          <MetricCard
            label="Expiring within 90 days"
            value={formatNumber(upcomingExpiryUnits)}
            detail={`${upcomingExpiryItems.length} items in days 31-90`}
            icon={CalendarClock}
            color="amber"
          />

          <MetricCard
            label="Expiry-date coverage"
            value={`${expiryCoverage.toFixed(1)}%`}
            detail={`${expiryRecords.length} of ${inventory.length} items have valid expiry dates`}
            icon={Package}
            color="green"
          />
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900">
                Inventory at expiry risk
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Expired stock and stock approaching its expiry date.
              </p>
            </div>
            <CalendarClock className="text-amber-600" size={22} />
          </div>

          {expiryRiskItems.length === 0 ? (
            <div className="py-10 text-center">
              <CheckCircle2
                className="mx-auto text-green-500"
                size={34}
              />
              <p className="mt-3 font-semibold text-slate-800">
                No recorded expiry risks
              </p>
              <p className="mt-1 text-sm text-slate-400">
                No items with recorded expiry dates are expired or due within 90 days.
              </p>
            </div>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Quantity at risk</th>
                    <th className="px-4 py-3">Expiry date</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expiryRiskItems.map(item => (
                    <tr key={item.id}>
                      <td className="px-4 py-4 font-semibold text-slate-800">
                        {item.name}
                      </td>
                      <td className="px-4 py-4 text-slate-500">
                        {item.category}
                      </td>
                      <td className="px-4 py-4 font-semibold">
                        {formatNumber(item.quantity)}
                      </td>
                      <td className="px-4 py-4 text-slate-500">
                        {formatExpiryDate(item.expiryDate)}
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${item.expiryInfo.color}`}
                        >
                          {item.expiryInfo.status}
                        </span>
                        <p className="mt-1 text-xs text-slate-400">
                          {item.expiryInfo.status === "Expired"
                            ? `${Math.abs(item.expiryInfo.daysRemaining)} days past expiry`
                            : item.expiryInfo.daysRemaining === 0
                              ? "Expires today"
                              : `${item.expiryInfo.daysRemaining} days remaining`}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-4 text-xs text-slate-400">
            Quantities represent current recorded stock, not confirmed wastage.
            Expired items should be quarantined and handled according to facility policy.
          </p>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900">Inventory health</h2>
              <p className="mt-1 text-xs text-slate-400">
                Current stock compared with minimum levels
              </p>
            </div>
            <Package className="text-blue-600" size={21} />
          </div>

          <div className="mt-6 space-y-5">
            {[
              {
                label: "Healthy",
                count: healthyItems.length,
                color: "bg-green-500",
                text: "text-green-700",
              },
              {
                label: "Low stock",
                count: lowItems.length,
                color: "bg-amber-500",
                text: "text-amber-700",
              },
              {
                label: "Critical",
                count: criticalItems.length,
                color: "bg-red-500",
                text: "text-red-700",
              },
            ].map(status => {
              const percentage = inventory.length
                ? (status.count / inventory.length) * 100
                : 0;

              return (
                <div key={status.label}>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="font-medium text-slate-700">
                      {status.label}
                    </span>
                    <span className={`font-semibold ${status.text}`}>
                      {status.count} items ({percentage.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${status.color}`}
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {inventory.length === 0 && (
            <p className="mt-5 text-sm text-slate-400">
              No inventory records are available yet.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900">Stock movement summary</h2>
              <p className="mt-1 text-xs text-slate-400">
                Received and issued quantities in the selected period
              </p>
            </div>
            <Activity className="text-blue-600" size={21} />
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-green-50 p-4">
              <div className="flex items-center gap-2 text-green-700">
                <ArrowDownToLine size={17} />
                <span className="text-xs font-medium">Units received</span>
              </div>
              <p className="mt-2 text-2xl font-bold text-green-800">
                {formatNumber(receivedUnits)}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 p-4">
              <div className="flex items-center gap-2 text-amber-700">
                <ArrowUpFromLine size={17} />
                <span className="text-xs font-medium">Units issued</span>
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-800">
                {formatNumber(issuedUnits)}
              </p>
            </div>
          </div>

          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-700">
                Daily activity - Last 7 days
              </h3>
              <div className="flex gap-3 text-xs text-slate-500">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-green-500" />
                  Received
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  Issued
                </span>
              </div>
            </div>

            <div className="flex h-36 items-end justify-between gap-2 border-b border-slate-100 pb-1">
              {lastSevenDays.map(day => (
                <div
                  key={day.label}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-2"
                >
                  <div className="flex h-full w-full items-end justify-center gap-1">
                    <div
                      title={`Received: ${day.received}`}
                      className="w-3 rounded-t bg-green-500"
                      style={{
                        height: `${Math.max(
                          day.received ? (day.received / maxDailyMovement) * 100 : 0,
                          day.received ? 4 : 0
                        )}%`,
                      }}
                    />
                    <div
                      title={`Issued: ${day.issued}`}
                      className="w-3 rounded-t bg-amber-500"
                      style={{
                        height: `${Math.max(
                          day.issued ? (day.issued / maxDailyMovement) * 100 : 0,
                          day.issued ? 4 : 0
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="text-[11px] text-slate-400">{day.label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="font-bold text-slate-900">Stock by category</h2>
          <p className="mt-1 text-xs text-slate-400">
            Total available units grouped by inventory category
          </p>

          <div className="mt-6 space-y-4">
            {categories.map(([category, quantity]) => (
              <div key={category}>
                <div className="mb-2 flex justify-between gap-3 text-sm">
                  <span className="font-medium text-slate-700">{category}</span>
                  <span className="text-slate-500">
                    {formatNumber(quantity)} units
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-blue-600"
                    style={{ width: `${(quantity / largestCategory) * 100}%` }}
                  />
                </div>
              </div>
            ))}

            {categories.length === 0 && (
              <p className="text-sm text-slate-400">
                No inventory categories to display.
              </p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2">
            <ClipboardList className="text-blue-600" size={21} />
            <h2 className="font-bold text-slate-900">Resource requests</h2>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Request status counts for the selected period
          </p>

          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-amber-50 p-4">
              <p className="text-xs font-medium text-amber-700">Pending</p>
              <p className="mt-2 text-2xl font-bold text-amber-800">
                {pendingRequests}
              </p>
            </div>
            <div className="rounded-xl bg-blue-50 p-4">
              <p className="text-xs font-medium text-blue-700">Approved</p>
              <p className="mt-2 text-2xl font-bold text-blue-800">
                {approvedRequests}
              </p>
            </div>
            <div className="rounded-xl bg-green-50 p-4">
              <p className="text-xs font-medium text-green-700">Fulfilled</p>
              <p className="mt-2 text-2xl font-bold text-green-800">
                {fulfilledRequests}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Total requests</p>
              <p className="mt-2 text-2xl font-bold text-slate-800">
                {formatNumber(filteredRequests.length)}
              </p>
            </div>
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <Building2 className="text-blue-600" size={21} />
          <h2 className="font-bold text-slate-900">Facility resource overview</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Inventory records and expiry exposure associated with each facility.
        </p>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-4 py-3">Facility</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3">Available units</th>
                <th className="px-4 py-3">Stock alerts</th>
                <th className="px-4 py-3">Expired units</th>
                <th className="px-4 py-3">Expiring units</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {facilitiesWithStock.map(facility => (
                <tr key={facility.id}>
                  <td className="px-4 py-4 font-semibold text-slate-800">
                    {facility.name}
                  </td>
                  <td className="px-4 py-4 text-slate-500">
                    {facility.type || "â€”"}
                  </td>
                  <td className="px-4 py-4">{facility.itemCount}</td>
                  <td className="px-4 py-4">
                    {formatNumber(facility.units)}
                  </td>
                  <td className="px-4 py-4">
                    <span className={
                      facility.attention
                        ? "font-semibold text-amber-700"
                        : "text-green-700"
                    }>
                      {facility.attention}
                    </span>
                  </td>
                  <td className="px-4 py-4 font-semibold text-red-700">
                    {formatNumber(facility.expiredUnits)}
                  </td>
                  <td className="px-4 py-4 font-semibold text-amber-700">
                    {formatNumber(facility.expiringUnits)}
                  </td>
                </tr>
              ))}
              {facilitiesWithStock.length === 0 && (
                <tr>
                  <td colSpan="7" className="px-4 py-8 text-center text-slate-400">
                    No facilities have been recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-slate-400">
        Analytics reflect records currently stored in this browser on this device.
        Historical figures depend on the dates recorded in your local database.
        Expiry analytics use current inventory quantities and are not filtered by the activity period.
      </p>
    </div>
  );
}

