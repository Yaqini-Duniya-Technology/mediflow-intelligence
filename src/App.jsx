
import { useEffect } from "react";
import { BrowserRouter, NavLink, Routes, Route, Navigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  ClipboardList,
  LayoutDashboard,
  History,
  Package,
  Settings,
  Truck,
  Users,
} from "lucide-react";

import Inventory from "./pages/Inventory";
import Alerts from "./pages/Alerts";
import Coordination from "./pages/Coordination";
import Movements from "./pages/Movements";
import Analytics from "./pages/Analytics";
import { useAuth } from "./auth/AuthProvider";
import { syncNow } from "./offline/sync";

const navigation = [
  { label: "Dashboard", path: "/", icon: LayoutDashboard },
  { label: "Inventory", path: "/inventory", icon: Package },
  { label: "Stock Movements", path: "/movements", icon: History },
  { label: "Alerts", path: "/alerts", icon: AlertTriangle },
  { label: "Coordination", path: "/coordination", icon: Truck },
  { label: "Analytics", path: "/analytics", icon: Activity },
];

const management = [
  { label: "Facilities", path: "/facilities", icon: Users },
  { label: "Settings", path: "/settings", icon: Settings },
];

function SidebarLink({ item }) {
  const Icon = item.icon;

  return (
    <NavLink
      to={item.path}
      end={item.path === "/"}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition ${
          isActive
            ? "bg-blue-600 text-white shadow-lg shadow-blue-200"
            : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        }`
      }
    >
      <Icon size={19} />
      {item.label}
    </NavLink>
  );
}

function Dashboard() {
  const stats = [
    { label: "Total Inventory Items", value: "1,284", change: "+8.2%", icon: Package, color: "blue" },
    { label: "Low Stock Alerts", value: "24", change: "+4", icon: AlertTriangle, color: "amber" },
    { label: "Pending Requests", value: "18", change: "-12%", icon: ClipboardList, color: "purple" },
    { label: "Active Facilities", value: "32", change: "+2", icon: Building2, color: "green" },
  ];

  const activities = [
    { title: "Low stock detected", detail: "Amoxicillin 250mg is below minimum level", time: "10 minutes ago", color: "bg-amber-500" },
    { title: "New supply request", detail: "Kano General Hospital requested supplies", time: "35 minutes ago", color: "bg-blue-500" },
    { title: "Stock received", detail: "500 units of Surgical Gloves received", time: "1 hour ago", color: "bg-green-500" },
  ];

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;

          return (
            <div key={stat.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-500">{stat.label}</span>
                <div className="rounded-xl bg-blue-50 p-2.5 text-blue-600">
                  <Icon size={20} />
                </div>
              </div>
              <p className="mt-4 text-3xl font-bold">{stat.value}</p>
              <p className="mt-2 text-xs text-green-600">
                {stat.change} <span className="text-slate-400">from previous period</span>
              </p>
            </div>
          );
        })}
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border bg-white p-6">
          <h2 className="font-bold">Resource Intelligence</h2>
          <p className="mt-1 text-sm text-slate-400">
            Monitor critical supplies across your network.
          </p>

          <div className="mt-6 space-y-5">
            {[
              { name: "Paracetamol 500mg", stock: 120, percent: 35, color: "bg-amber-500" },
              { name: "Surgical Gloves", stock: 850, percent: 85, color: "bg-blue-600" },
              { name: "Amoxicillin 250mg", stock: 45, percent: 15, color: "bg-red-500" },
              { name: "Syringes 5ml", stock: 320, percent: 70, color: "bg-green-500" },
            ].map(item => (
              <div key={item.name}>
                <div className="mb-2 flex justify-between text-sm">
                  <span className="font-medium">{item.name}</span>
                  <span className="text-slate-500">{item.stock} units</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100">
                  <div
                    className={`h-2 rounded-full ${item.color}`}
                    style={{ width: `${item.percent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border bg-white p-6">
          <h2 className="font-bold">Recent Activity</h2>

          <div className="mt-6 space-y-6">
            {activities.map(activity => (
              <div key={activity.title} className="flex gap-3">
                <span
                  className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${activity.color}`}
                />
                <div>
                  <p className="text-sm font-semibold">{activity.title}</p>
                  <p className="mt-1 text-xs text-slate-500">{activity.detail}</p>
                  <p className="mt-2 text-xs text-slate-400">{activity.time}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function Placeholder({ title }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mt-2 text-sm text-slate-500">
        This module is coming next. We're building MediFlow one working feature at a time.
      </p>
    </div>
  );
}

function AppLayout() {
  const { user, signOut } = useAuth();

  // Automatically synchronise after login and when connectivity returns.
  useEffect(() => {
    if (!user?.id) return;

    const runSync = () => {
      if (!navigator.onLine) return;

      syncNow().catch(error => {
        console.error("Background sync failed:", error);
      });
    };

    runSync();

    window.addEventListener("online", runSync);

    return () => {
      window.removeEventListener("online", runSync);
    };
  }, [user?.id]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 md:flex">
      <aside className="w-full border-r border-slate-200 bg-white p-5 md:min-h-screen md:w-64">
        <div className="mb-10 flex items-center gap-3 px-2">
          <div className="rounded-xl bg-blue-600 p-2.5 text-white">
            <Activity size={24} />
          </div>
          <div>
            <h1 className="text-xl font-bold">MediFlow</h1>
            <p className="text-xs text-slate-400">Intelligence Platform</p>
          </div>
        </div>

        <p className="mb-3 px-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Workspace
        </p>

        <nav className="space-y-1">
          {navigation.map(item => (
            <SidebarLink key={item.path} item={item} />
          ))}
        </nav>

        <p className="mb-3 mt-9 px-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Management
        </p>

        <nav className="space-y-1">
          {management.map(item => (
            <SidebarLink key={item.path} item={item} />
          ))}
        </nav>

        <div className="mt-10 rounded-2xl bg-blue-50 p-4">
          <div className="flex items-center gap-2 text-blue-700">
            <Activity size={18} />
            <span className="text-sm font-semibold">MediFlow Network</span>
          </div>

          <p className="mt-2 text-xs leading-5 text-slate-500">
            Connected healthcare resource management.
          </p>

          <p className="mt-3 flex items-center gap-2 text-xs font-medium text-green-700">
            <span className="h-2 w-2 rounded-full bg-green-500" />
            Demo environment
          </p>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-5 md:p-8">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-400">Healthcare Resource Management</p>
            <h2 className="mt-1 text-2xl font-bold md:text-3xl">
              Dashboard Overview
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Monitor resources and coordinate healthcare supplies.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button className="relative rounded-xl border bg-white p-3 text-slate-500">
              <Bell size={19} />
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500" />
            </button>

            <div className="flex items-center gap-3 rounded-xl border bg-white p-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 font-bold text-blue-700">
                {user?.email?.charAt(0).toUpperCase() || "U"}
              </div>

              <div className="hidden sm:block">
                <p className="text-sm font-semibold">Administrator</p>
                <p className="text-xs text-slate-400">{user?.email}</p>
              </div>

              <button
                onClick={() =>
                  signOut().catch(error =>
                    console.error("Sign out failed:", error)
                  )
                }
                className="rounded-lg px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/movements" element={<Movements />} />
          <Route path="/alerts" element={<Alerts />} />
          <Route path="/coordination" element={<Coordination />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/facilities" element={<Placeholder title="Facilities" />} />
          <Route path="/settings" element={<Placeholder title="Settings" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>

        <footer className="mt-8 text-xs text-slate-400">
          MediFlow Intelligence · Hackathon demo · Sample data only
        </footer>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppLayout />
    </BrowserRouter>
  );
}
