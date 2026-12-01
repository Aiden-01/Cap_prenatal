import { useEffect, useId, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { availableModules } from '../utils/accessRules';
import {
  LayoutDashboard, Users, UserPlus, BarChart3,
  Settings, Menu, Moon, Sun, MapPin, MapPinned, History
} from "lucide-react";
import "./SidebarTheme.css";

const NAV_ICONS = {
  '/dashboard': LayoutDashboard, '/pacientes': Users, '/nuevo': UserPlus,
  '/reportes': BarChart3, '/mapa-riesgo': MapPin, '/usuarios': Settings,
  '/comunidades': MapPinned, '/historial': History,
};

// Color fijo del sidebar — no depende del tema, siempre oscuro
const SIDEBAR_BG = "#122033";
const SIDEBAR_BG_ITEM_HOVER = "rgba(255,255,255,0.055)";

function getThemeKey(usuario) {
  return `theme:${usuario?.username || usuario?.id || "default"}`;
}

function getInitialTheme(usuario) {
  return localStorage.getItem(getThemeKey(usuario)) || localStorage.getItem("theme") || "light";
}

export default function Sidebar({
  usuario, menuOpen, setMenuOpen, isMobile,
  collapsed, setCollapsed
}) {
  const navigate  = useNavigate();
  const location  = useLocation();

  const themeKey = getThemeKey(usuario);
  const [theme, setTheme] = useState(() => ({
    key: themeKey,
    dark: getInitialTheme(usuario) === "dark",
  }));
  const dark = theme.key === themeKey
    ? theme.dark
    : getInitialTheme(usuario) === "dark";
  const themeGroup = useId();
  const visible = !isMobile || menuOpen;

  // 🌙 DARK MODE
  useEffect(() => {
    const html = document.documentElement;
    if (dark) {
      html.classList.add("dark");
      localStorage.setItem(themeKey, "dark");
      localStorage.setItem("theme", "dark");
    } else {
      html.classList.remove("dark");
      localStorage.setItem(themeKey, "light");
      localStorage.setItem("theme", "light");
    }
  }, [dark, themeKey]);

  useEffect(() => {
    if (isMobile || collapsed) return;

    const handleOutsideClick = (event) => {
      const sidebar = document.querySelector("[data-app-sidebar]");
      if (sidebar && !sidebar.contains(event.target)) {
        setCollapsed(true);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [collapsed, isMobile, setCollapsed]);

  const handleNav = (path) => {
    navigate(path);
    if (isMobile) setMenuOpen(false);
  };

  const items = availableModules(usuario).map((item, index) => ({
    ...item, icon: NAV_ICONS[item.path], delay: index * 50,
  }));

  return (
    <>
      {/* OVERLAY */}
      {isMobile && menuOpen && (
        <div
          onClick={() => setMenuOpen(false)}
          className="sidebar-mobile-overlay"
          aria-hidden="true"
          style={{
            position: "fixed", inset: 0,
            background: "rgba(0,0,0,0.45)",
            backdropFilter: "blur(2px)",
            zIndex: 90,
          }}
        />
      )}

      {/* SIDEBAR */}
      <aside
        id="app-sidebar"
        data-app-sidebar
        inert={!visible}
        style={{
          position: "fixed",
          top: 0, left: 0,
          height: "100%",
          width: collapsed ? 80 : 260,
          // ✅ Color fijo — nunca depende de --text ni de variables del tema
          background: SIDEBAR_BG,
          color: "#fff",
          zIndex: 100,
          transform: isMobile
            ? (menuOpen ? "translateX(0)" : "translateX(-100%)")
            : "translateX(0)",
          transition: "all 0.35s cubic-bezier(0.34,1.56,0.64,1)",
          display: "flex",
          flexDirection: "column",
          borderRight: "1px solid rgba(255,255,255,0.06)",
        }}
      >
        {/* HEADER */}
        <div className="sidebar-header" style={{ padding: "1rem 1rem 0.5rem" }}>
          {isMobile && <div className="mobile-sidebar-toggle-slot" aria-hidden="true" />}
          {!isMobile && <button
            onClick={() => setCollapsed(!collapsed)}
            type="button"
            aria-label={collapsed ? "Expandir navegación principal" : "Contraer navegación principal"}
            style={{
              background: "transparent", border: "none",
              color: "#fff", cursor: "pointer",
              padding: "0.4rem", borderRadius: 6,
              display: "flex",
            }}
          >
            <Menu size={20} />
          </button>}

          {!collapsed && (
            <div style={{ marginTop: "0.75rem" }}>
              <h2 style={{
                fontSize: "1rem", fontWeight: 700,
                color: "#fff", margin: 0,
              }}>
                CAP El Chal
              </h2>
              <p style={{ fontSize: "0.75rem", opacity: 0.5, margin: "2px 0 0" }}>
                Expedientes Prenatales
              </p>
            </div>
          )}
        </div>

        {/* NAV */}
        <nav className="sidebar-nav" style={{ flex: 1, padding: "0.75rem 0.5rem", overflowY: "auto" }}>
          {items.map(({ label, path, icon: Icon, delay }) => {
            const isActive = path === '/reportes' ? location.pathname === path : location.pathname.startsWith(path);
            return (
              <div key={path} style={{ position: "relative" }}>
                <button
                  aria-label={label}
                  onClick={() => handleNav(path)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: collapsed ? "center" : "flex-start",
                    gap: "0.75rem",
                    width: "100%",
                    padding: "0.65rem 0.75rem",
                    borderRadius: 8,
                    marginBottom: 4,
                    border: "none",
                    cursor: "pointer",
                    background: isActive
                      ? "var(--primary)"
                      : SIDEBAR_BG_ITEM_HOVER,
                    color: isActive ? "#fff" : "rgba(255,255,255,0.72)",
                    fontWeight: isActive ? 700 : 500,
                    fontSize: "0.9rem",
                    // 🎬 animación
                    opacity: visible ? 1 : 0,
                    transform: visible ? "translateX(0)" : "translateX(-10px)",
                    transition: `opacity 0.3s ease ${delay}ms,
                                 transform 0.3s ease ${delay}ms,
                                 background 0.15s ease,
                                 color 0.15s ease`,
                  }}
                  className="sidebar-item"
                >
                  <Icon className="sidebar-item-icon" size={20} />
                  {!collapsed && <span className="sidebar-item-label">{label}</span>}
                </button>

                {/* TOOLTIP cuando collapsed */}
                {collapsed && (
                  <span className="tooltip">{label}</span>
                )}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-theme-footer">
          <div
            className="sidebar-theme-switch"
            role="group"
            aria-label="Tema de la interfaz"
            data-theme={dark ? "dark" : "light"}
          >
            <label className="sidebar-theme-option">
              <input
                type="radio"
                name={themeGroup}
                checked={!dark}
                aria-label="Tema claro"
                onChange={() => setTheme({ key: themeKey, dark: false })}
              />
              <span className="sidebar-theme-segment">
                <Sun size={17} aria-hidden="true" />
                {!collapsed && <span>Claro</span>}
              </span>
            </label>
            <label className="sidebar-theme-option">
              <input
                type="radio"
                name={themeGroup}
                checked={dark}
                aria-label="Tema oscuro"
                onChange={() => setTheme({ key: themeKey, dark: true })}
              />
              <span className="sidebar-theme-segment">
                <Moon size={17} aria-hidden="true" />
                {!collapsed && <span>Oscuro</span>}
              </span>
            </label>
          </div>
        </div>
      </aside>
    </>
  );
}
