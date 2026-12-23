import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Icon } from '../design-system/Icon';
import { Badge, Button } from '../design-system/components';
import { Logo } from '../design-system/Logo';
import { useApi } from '../lib/api';
import { useAuth } from './auth';
import { NAV } from './nav';
import { OverviewPage } from './pages/OverviewPage';
import { LaunchPage } from './pages/LaunchPage';
import { EventsPage } from './pages/EventsPage';
import { EventEditorPage } from './pages/EventEditorPage';
import { SettingsPage } from './pages/SettingsPage';
import { PlannedPage } from './pages/PlannedPage';
import { TemplateLibraryPage } from './templates/TemplateLibraryPage';
import { TemplateEditorPage } from './templates/TemplateEditorPage';
import { EventDashboardPage } from './events/EventDashboardPage';
import { EventDesignPage } from './events/EventDesignPage';
import { ThemesPage } from './themes/ThemesPage';
import { ThemeEditorPage } from './themes/ThemeEditorPage';
import { DevicesPage } from './devices/DevicesPage';
import { ProductsPage } from './production/ProductsPage';
import { StickersPage } from './stickers/StickersPage';
import { CustomerAppPage } from './customerApp/CustomerAppPage';
import { PrintManagerPage } from './production/PrintManagerPage';
import { PrintOrdersPage } from './production/PrintOrdersPage';
import { DeliveryPage } from './production/DeliveryPage';
import { GalleryPage, SessionsPage } from './sessions/SessionsPage';

const ROLE_LABEL = { owner: 'Owner', manager: 'Manager', operator: 'Operator' } as const;

export function AdminLayout() {
  const { user, signOut } = useAuth();
  const mode = useApi('mode:get');

  return (
    <div className="admin">
      <aside className="sidebar">
        <div className="sidebar__brand">
          <Logo size={48} variant="mark" />
          <div>
            <div className="sidebar__name">SiquiCrafts</div>
            <div className="sidebar__tag">Photo Booth · Admin</div>
          </div>
        </div>
        <nav className="sidebar__nav" aria-label="Admin sections">
          {NAV.map((item) => (
            <NavLink key={item.path} to={item.path} className={({ isActive }) => `nav-item${isActive ? ' is-active' : ''}`}>
              <Icon name={item.icon} size={19} />
              <span className="nav-item__label">{item.label}</span>
              {item.phase > 4 && <span className="nav-item__soon">P{item.phase}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar__foot">
          <div className="sidebar__user">
            <span className="avatar" aria-hidden>
              {user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="sidebar__user-name">{user.displayName}</div>
              <div className="sidebar__user-role">{ROLE_LABEL[user.role]}</div>
            </div>
          </div>
          <Button variant="ghost" size="sm" icon="logout" onClick={() => void signOut()} aria-label="Sign out">
            Sign out
          </Button>
        </div>
      </aside>

      <div className="admin__main">
        <header className="topbar">
          <div className="topbar__mode">
            {mode.data?.mode === 'event' ? (
              <Badge tone="coral" dot>
                Event Mode · {mode.data.activeEventName}
              </Badge>
            ) : (
              <Badge tone="teal" dot>
                Tourist Mode
              </Badge>
            )}
          </div>
          <NavLink to="/launch" className="btn btn--sunset btn--sm">
            <Icon name="camera" size={16} /> Launch Photo Booth
          </NavLink>
        </header>
        <main className="admin__content">
          <Routes>
            <Route path="/" element={<Navigate to="/overview" replace />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/launch" element={<LaunchPage />} />
            <Route path="/events" element={<EventsPage />} />
            <Route path="/events/new" element={<EventEditorPage />} />
            <Route path="/events/:id" element={<EventEditorPage />} />
            <Route path="/events/:id/dashboard" element={<EventDashboardPage />} />
            <Route path="/events/:id/designs/new" element={<EventDesignPage />} />
            <Route path="/events/:id/designs/:designId" element={<EventDesignPage />} />
            <Route path="/themes" element={<ThemesPage />} />
            <Route path="/themes/new" element={<ThemeEditorPage />} />
            <Route path="/themes/:id" element={<ThemeEditorPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/templates" element={<TemplateLibraryPage />} />
            <Route path="/template-editor" element={<TemplateEditorPage />} />
            <Route path="/template-editor/:id" element={<TemplateEditorPage />} />
            <Route path="/sessions" element={<SessionsPage />} />
            <Route path="/gallery" element={<GalleryPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/stickers" element={<StickersPage />} />
            <Route path="/customer-app" element={<CustomerAppPage />} />
            <Route path="/print" element={<PrintManagerPage />} />
            <Route path="/print-orders" element={<PrintOrdersPage />} />
            <Route path="/delivery" element={<DeliveryPage />} />
            {NAV.filter((n) => n.phase > 4).map((n) => (
              <Route key={n.path} path={n.path} element={<PlannedPage item={n} />} />
            ))}
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
