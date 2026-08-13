import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  ClipboardList,
  Clock3,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Home,
  Info,
  LayoutList,
  ListChecks,
  LockKeyhole,
  Mail,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  Users,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ActivityEvent,
  ActionRequiredItem,
  BookOfBusiness,
  Claim,
  Client,
  CommunicationDraft,
  BrokerageWorkspaceRecord,
  IntegrationException,
  ExchangeOverview,
  ExchangeOutboxEvent,
  EmailIntakeRecord,
  DocumentItem,
  DraftItem,
  NeutralIntegrationPort,
  NotificationItem,
  PlatformActivityEntry,
  PlatformUser,
  PolicyRecord,
  Quote,
  SLAPreferences,
  StaffMember,
  TenantBranding,
  ViewTab,
} from './types';
import { api, clearSession, getAuthToken, setActiveTenantId, setActiveUserId, setAuthToken } from './lib/api';
import { getMobileNavigationA11yState } from './lib/mobileNavigationA11y';

type WorkspaceData = {
  branding: TenantBranding;
  books: BookOfBusiness[];
  staff: StaffMember[];
  clients: Client[];
  quotes: Quote[];
  claims: Claim[];
  documents: DocumentItem[];
  actions: ActionRequiredItem[];
  policies: PolicyRecord[];
  notifications: NotificationItem[];
  communications: CommunicationDraft[];
  activities: ActivityEvent[];
  drafts: DraftItem[];
  ports: NeutralIntegrationPort[];
  integrationExceptions: IntegrationException[];
  exchange: ExchangeOverview;
  sla: SLAPreferences;
};

const emptyWorkspace: WorkspaceData = {
  branding: {
    tenantId: 'hrs-insurance', brokerageName: 'BrokerPro SA', logoUrl: '', primaryColor: '#12243d',
    accentColor: '#0d765d', coBrandingText: 'Brokerage workspace', subdomain: '', status: 'Draft', verifiedDomain: '',
  },
  books: [], staff: [], clients: [], quotes: [], claims: [], documents: [], actions: [], policies: [],
  notifications: [], communications: [], activities: [], drafts: [], ports: [], integrationExceptions: [],
  exchange: { summary: { total: 0, blocked: 0, queued: 0, awaitingAcknowledgement: 0, acknowledged: 0, failed: 0, reconciliationRequired: 0, unmatchedEmail: 0, attentionRequired: 0 }, outbox: [], acknowledgements: [], statusEvents: [], emailIntake: [] },
  sla: { urgentThresholdHours: 24, overdueThresholdHours: 48, renewalWarningDays: 60, dashboardPriorityOrdering: 'urgent-first' },
};

const navItems: Array<{ id: ViewTab; label: string; icon: typeof Home }> = [
  { id: 'dashboard', label: 'Home', icon: Home },
  { id: 'actions-required', label: 'Actions Required', icon: ListChecks },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'policies', label: 'Policies', icon: ShieldCheck },
  { id: 'quotes', label: 'Quotes', icon: FileText },
  { id: 'claims', label: 'Claims', icon: BriefcaseBusiness },
  { id: 'documents', label: 'Documents', icon: FolderOpen },
  { id: 'communications', label: 'Communications', icon: MessageSquare },
  { id: 'exchange', label: 'Submission Exchange', icon: RefreshCw },
  { id: 'brokerage-admin', label: 'Brokerage Administration', icon: Settings },
];

const durableScreens: ViewTab[] = ['dashboard', 'actions-required', 'clients', 'client-detail', 'policies', 'policy-detail', 'quotes', 'new-quote', 'quote-detail', 'claims', 'fnol-claim', 'claim-detail', 'documents', 'communications', 'exchange', 'brokerage-admin', 'platform-control'];

function readRouteState() {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('screen') as ViewTab;
  return {
    screen: durableScreens.includes(requested) ? requested : 'dashboard' as ViewTab,
    clientId: params.get('client') || undefined,
    policyId: params.get('policy') || undefined,
    quoteId: params.get('quote') || undefined,
    claimId: params.get('claim') || undefined,
  };
}

function routeUrl(screen: ViewTab, ids: { clientId?: string; policyId?: string; quoteId?: string; claimId?: string }) {
  const params = new URLSearchParams({ screen });
  if (ids.clientId) params.set('client', ids.clientId);
  if (ids.policyId) params.set('policy', ids.policyId);
  if (ids.quoteId) params.set('quote', ids.quoteId);
  if (ids.claimId) params.set('claim', ids.claimId);
  return `${window.location.pathname}?${params.toString()}`;
}

const quoteStatuses = ['Draft', 'Recorded in BrokerPro', 'Awaiting broker information', 'Ready for internal review', 'Under review', 'Terms received', 'Client review', 'Accepted', 'Declined', 'Closed', 'Integration Not Configured'];
const claimStatuses = ['Draft FNOL', 'Recorded in BrokerPro', 'Awaiting evidence', 'Ready for internal review', 'Under review', 'Update available', 'Closed', 'Integration Not Configured'];

function formatDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatDateOnly(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium' }).format(date);
}

function StatusBadge({ value }: { value?: string }) {
  const text = value || 'Not set';
  const tone = /integration|not configured|queued|stale/i.test(text) ? 'amber' : /draft/i.test(text) ? 'slate' : /awaiting|review|terms|update|pending/i.test(text) ? 'blue' : /declined|overdue|urgent|blocked|failed|reconciliation|required|unmatched/i.test(text) ? 'red' : /accepted|recorded|closed|active|acknowledged|configured|applied|matched/i.test(text) ? 'green' : 'slate';
  return <span className={`status-badge ${tone}`}>{text}</span>;
}

function EmptyState({ icon: Icon = CircleDashed, title, body, action }: { icon?: typeof CircleDashed; title: string; body: string; action?: React.ReactNode }) {
  return <div className="empty-state"><Icon size={24} aria-hidden="true" /><div><h3>{title}</h3><p>{body}</p>{action}</div></div>;
}

function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="inline-error" role="alert"><AlertCircle size={17} /><span>{message}</span>{onRetry && <button className="link-button" onClick={onRetry}>Retry</button>}</div>;
}

function InlineNotice({ message }: { message: string }) {
  return <div className="inline-notice" role="status"><CheckCircle2 size={17} /><span>{message}</span></div>;
}

function LoadingState({ label = 'Loading BrokerPro data…' }: { label?: string }) {
  return <div className="loading-state" role="status"><span className="spinner" />{label}</div>;
}

function Button({ children, variant = 'primary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'quiet' | 'danger' }) {
  return <button className={`button ${variant} ${className}`} {...props}>{children}</button>;
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); return; }
      if (event.key !== 'Tab' || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')) as HTMLElement[];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); openerRef.current?.focus(); };
  }, []);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={modalRef} className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-heading"><h2 id="modal-title">{title}</h2><button ref={closeRef} className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></div>
      {children}
    </section>
  </div>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (payload: any) => void }) {
  const [mode, setMode] = useState<'sign-in' | 'invite'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = mode === 'sign-in' ? await api.login(email, password) : await api.acceptInvite(email, inviteToken, password);
      const authResult = result as any;
      setAuthToken(authResult.token); setActiveTenantId(mode === 'sign-in' ? authResult.tenantId : 'hrs-insurance'); setActiveUserId(authResult.user?.id || ''); onAuthenticated(mode === 'sign-in' ? authResult : { ...authResult, principalType: 'brokerage', tenantId: 'hrs-insurance', tenantBranding: null });
    } catch (err: any) { setError(err.message || 'Unable to continue.'); }
    finally { setSaving(false); }
  };
  return <div className="auth-shell"><div className="auth-panel"><div className="brand-mark">BP</div><p className="eyebrow">BrokerPro SA</p><h1>{mode === 'sign-in' ? 'Sign in to your brokerage workspace' : 'Accept your invitation'}</h1><p className="muted">Use the existing prototype authentication flow to access records returned for your brokerage.</p>
    <form onSubmit={submit} className="stack-form"><label>Email or user ID<input required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>{mode === 'invite' && <label>Invitation token<input required value={inviteToken} onChange={(e) => setInviteToken(e.target.value)} /></label>}<label>Password<input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} /></label>{error && <InlineError message={error} />}<Button type="submit" disabled={saving}>{saving ? 'Working…' : mode === 'sign-in' ? 'Sign in' : 'Accept invitation'}</Button></form>
    <button className="text-button" onClick={() => { setMode(mode === 'sign-in' ? 'invite' : 'sign-in'); setError(''); }}>{mode === 'sign-in' ? 'I have an invitation' : 'Back to sign in'}</button>
  </div></div>;
}

function App() {
  const [authResolved, setAuthResolved] = useState(false);
  const [user, setUser] = useState<StaffMember | PlatformUser | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceData>(emptyWorkspace);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const initialRoute = readRouteState();
  const [screen, setScreen] = useState<ViewTab>(initialRoute.screen);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.matchMedia('(max-width: 820px)').matches);
  const [search, setSearch] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const mobileOpenerRef = useRef<HTMLElement | null>(null);
  const routePopRef = useRef(false);
  const routeInitialRef = useRef(true);
  const [selectedClientId, setSelectedClientId] = useState<string | undefined>(initialRoute.clientId);
  const [selectedPolicyId, setSelectedPolicyId] = useState<string | undefined>(initialRoute.policyId);
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | undefined>(initialRoute.quoteId);
  const [selectedClaimId, setSelectedClaimId] = useState<string | undefined>(initialRoute.claimId);

  const loadWorkspace = async () => {
    setLoading(true); setLoadError('');
    try {
      const [branding, books, staff, clients, quotes, claims, documents, actions, policies, notifications, communications, activities, drafts, ports, integrationExceptions, exchange, sla] = await Promise.all([
        api.getBranding(), api.getBooks(), api.getStaff(), api.getClients(), api.getQuotes(), api.getClaims(), api.getDocuments(), api.getActions(), api.getPolicies(), api.getNotifications(), api.getCommunications(), api.getActivities(), api.getDrafts(), api.getPorts(), api.getIntegrationExceptions(), api.getExchangeOverview(), api.getSlaPreferences(),
      ]);
      setWorkspace({ branding, books, staff, clients, quotes, claims, documents, actions, policies, notifications, communications, activities, drafts, ports, integrationExceptions, exchange, sla });
    } catch (err: any) {
      if (err.status === 401) { clearSession(); setUser(null); }
      setLoadError(err.message || 'The workspace could not be loaded.');
    } finally { setLoading(false); }
  };

  useEffect(() => {
    const token = getAuthToken();
    if (!token) { setAuthResolved(true); return; }
    api.getMe().then((result) => { setActiveTenantId(result.tenantId); setUser(result.user || result.platformUser || null); if (result.tenantBranding) setWorkspace((current) => ({ ...current, branding: result.tenantBranding! })); }).catch(() => clearSession()).finally(() => setAuthResolved(true));
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 820px)');
    const onViewportChange = () => setIsMobileViewport(mediaQuery.matches);
    onViewportChange();
    mediaQuery.addEventListener('change', onViewportChange);
    return () => mediaQuery.removeEventListener('change', onViewportChange);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readRouteState();
      routePopRef.current = true;
      setScreen(next.screen); setSelectedClientId(next.clientId); setSelectedPolicyId(next.policyId); setSelectedQuoteId(next.quoteId); setSelectedClaimId(next.claimId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const nextUrl = routeUrl(screen, { clientId: selectedClientId, policyId: selectedPolicyId, quoteId: selectedQuoteId, claimId: selectedClaimId });
    if (routeInitialRef.current || routePopRef.current) {
      window.history.replaceState({ screen }, '', nextUrl);
      routeInitialRef.current = false;
      routePopRef.current = false;
    } else {
      window.history.pushState({ screen }, '', nextUrl);
    }
  }, [screen, selectedClientId, selectedPolicyId, selectedQuoteId, selectedClaimId]);

  useEffect(() => {
    if (!showAccountMenu) return;
    const opener = document.activeElement as HTMLElement | null;
    accountTriggerRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setShowAccountMenu(false); }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node) && !accountTriggerRef.current?.contains(event.target as Node)) setShowAccountMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointerDown); opener?.focus(); };
  }, [showAccountMenu]);

  useEffect(() => {
    if (!mobileOpen) return;
    mobileOpenerRef.current = document.activeElement as HTMLElement;
    mobileCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMobileOpen(false); return; }
      if (event.key !== 'Tab' || !mobileNavRef.current) return;
      const focusable = Array.from(mobileNavRef.current.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')) as HTMLElement[];
      if (!focusable.length) return;
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); mobileOpenerRef.current?.focus(); };
  }, [mobileOpen]);

  useEffect(() => { if (user && user.role !== 'Platform Superuser') loadWorkspace(); }, [user]);

  const handleAuthenticated = (result: any) => { setActiveTenantId(result.tenantId); setUser(result.user || result.platformUser); setWorkspace((current) => ({ ...current, branding: result.tenantBranding || current.branding })); setScreen(result.principalType === 'platform' ? 'platform-control' : readRouteState().screen === 'platform-control' ? 'dashboard' : readRouteState().screen); };
  const navigate = (next: ViewTab) => { setScreen(next); setMobileOpen(false); setShowNotifications(false); setShowAccountMenu(false); setSearch(''); };
  const refreshAfterMutation = async () => { await loadWorkspace(); };
  const handleSignOut = async () => {
    await api.logout().catch(() => undefined);
    clearSession();
    setShowAccountMenu(false);
    setShowNotifications(false);
    setWorkspace(emptyWorkspace);
    setUser(null);
  };

  const mobileNavigationA11y = getMobileNavigationA11yState(isMobileViewport, mobileOpen);

  if (!authResolved) return <LoadingState label="Preparing sign-in…" />;
  if (!user) return <AuthScreen onAuthenticated={handleAuthenticated} />;
  if (user.role === 'Platform Superuser') return <PlatformControlCenter user={user} onSignOut={handleSignOut} />;

  return <div className="app-shell" style={{ '--accent': workspace.branding.accentColor, '--primary': workspace.branding.primaryColor } as React.CSSProperties}>
    <header className="topbar"><div className="topbar-left"><button className="icon-button mobile-only" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={20} /></button><div className="brand-mark small">BP</div><div className="tenant-lockup"><strong>{workspace.branding.brokerageName || 'Brokerage workspace'}</strong><span>{workspace.branding.coBrandingText}</span></div></div><div className="topbar-actions"><div className="global-search"><Search size={16} /><input aria-label="Global search" placeholder="Search clients, policies, quotes…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setSearch(''); } }} />{search && <SearchResults query={search} workspace={workspace} navigate={navigate} setSelectedClientId={setSelectedClientId} setSelectedPolicyId={setSelectedPolicyId} setSelectedQuoteId={setSelectedQuoteId} setSelectedClaimId={setSelectedClaimId} />}</div><button className="icon-button notification-button" aria-label="Notifications" onClick={() => setShowNotifications(!showNotifications)}><Bell size={18} />{workspace.notifications.some((item) => item.unread) && <span className="notification-dot" />}</button><button ref={accountTriggerRef} className="user-chip account-trigger" aria-haspopup="menu" aria-expanded={showAccountMenu} onClick={() => setShowAccountMenu(!showAccountMenu)}><span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="user-chip-copy"><strong>{user.name}</strong><small>{user.role}</small></span><ChevronDown size={14} /></button>{showAccountMenu && <div ref={accountMenuRef} className="account-menu" role="menu"><div className="account-menu-heading"><strong>{user.name}</strong><small>{user.email}</small></div><button role="menuitem" onClick={handleSignOut}><ArrowLeft size={15} /> Sign out</button></div>}</div></header>
    <div className="app-body"><aside ref={mobileNavRef} className={`sidebar ${mobileOpen ? 'open' : ''}`} {...mobileNavigationA11y}>{mobileOpen && <button ref={mobileCloseRef} className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={19} /></button>}<div className="sidebar-section-label">Workspace</div>{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-item ${screen === id ? 'active' : ''} ${id === 'brokerage-admin' && !user.role.includes('Administrator') && !user.role.includes('Operations Manager') ? 'hidden-nav' : ''}`} onClick={() => navigate(id)}><Icon size={17} /><span>{label}</span>{id === 'actions-required' && workspace.actions.length > 0 && <span className="nav-count">{workspace.actions.length}</span>}</button>)}<div className="sidebar-footer"><LockKeyhole size={14} /> Local prototype state</div></aside>{mobileOpen && <div className="sidebar-scrim" aria-hidden="true" onClick={() => setMobileOpen(false)} />}
      <main className="main-content">{loadError && <InlineError message={loadError} onRetry={loadWorkspace} />}{loading && <LoadingState />}{!loading && <ScreenRouter screen={screen} workspace={workspace} user={user} navigate={navigate} refresh={refreshAfterMutation} selectedClientId={selectedClientId} setSelectedClientId={setSelectedClientId} selectedPolicyId={selectedPolicyId} setSelectedPolicyId={setSelectedPolicyId} selectedQuoteId={selectedQuoteId} setSelectedQuoteId={setSelectedQuoteId} selectedClaimId={selectedClaimId} setSelectedClaimId={setSelectedClaimId} />}</main></div>
    {showNotifications && <NotificationDrawer notifications={workspace.notifications} onClose={() => setShowNotifications(false)} onRefresh={loadWorkspace} navigate={navigate} setSelectedQuoteId={setSelectedQuoteId} setSelectedClaimId={setSelectedClaimId} />}
  </div>;
}

function SearchResults({ query, workspace, navigate, setSelectedClientId, setSelectedPolicyId, setSelectedQuoteId, setSelectedClaimId }: any) {
  const q = query.toLowerCase();
  const clients = workspace.clients.filter((item: Client) => `${item.name} ${item.id} ${item.primaryContact}`.toLowerCase().includes(q)).slice(0, 4);
  const policies = workspace.policies.filter((item: PolicyRecord) => `${item.policyNumber} ${item.productLine} ${item.insurerDisplayName}`.toLowerCase().includes(q)).slice(0, 4);
  const quotes = workspace.quotes.filter((item: Quote) => `${item.id} ${item.clientName} ${item.productLine} ${item.submissionLedgerRef?.submissionId || ''}`.toLowerCase().includes(q)).slice(0, 4);
  const claims = workspace.claims.filter((item: Claim) => `${item.id} ${item.clientName} ${item.submissionLedgerRef?.submissionId || ''}`.toLowerCase().includes(q)).slice(0, 4);
  const hasResults = clients.length + policies.length + quotes.length + claims.length > 0;
  return <div className="search-results" role="listbox">{!hasResults ? <div className="search-empty">No matching records in the current client state.</div> : <>{[[clients, 'Clients'], [policies, 'Policies'], [quotes, 'Quotes'], [claims, 'Claims']].map(([items, label]: any) => items.length > 0 && <div key={label} className="search-group"><small>{label}</small>{items.map((item: any) => <button key={item.id} onClick={() => { if (label === 'Clients') { setSelectedClientId(item.id); navigate('client-detail'); } if (label === 'Policies') { setSelectedPolicyId(item.id); navigate('policy-detail'); } if (label === 'Quotes') { setSelectedQuoteId(item.id); navigate('quote-detail'); } if (label === 'Claims') { setSelectedClaimId(item.id); navigate('claim-detail'); } }}>{item.id}<span>{item.name || item.clientName || item.policyNumber}</span></button>)}</div>)}</>}</div>;
}

function PlatformControlCenter({ user, onSignOut }: { user: PlatformUser; onSignOut: () => void }) {
  const [tab, setTab] = useState<'registry' | 'onboarding' | 'activity'>('registry');
  const [workspaces, setWorkspaces] = useState<BrokerageWorkspaceRecord[]>([]);
  const [activity, setActivity] = useState<PlatformActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<any>();

  const load = async () => {
    setLoading(true); setError('');
    try { const [nextWorkspaces, nextActivity] = await Promise.all([api.getPlatformWorkspaces(), api.getPlatformActivity()]); setWorkspaces(nextWorkspaces); setActivity(nextActivity); }
    catch (err: any) { setError(err.message || 'The platform control centre could not be loaded.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const changeLifecycle = async (workspace: BrokerageWorkspaceRecord, next: string) => {
    if (!next) return;
    try { await api.updateBrokerageLifecycle(workspace.tenantId, next as BrokerageWorkspaceRecord['lifecycleState']); await load(); }
    catch (err: any) { setError(err.message || 'Lifecycle change was rejected by the server.'); }
  };

  return <div className="platform-shell"><header className="platform-topbar"><div className="platform-brand"><div className="brand-mark">BP</div><div><p className="eyebrow">Platform control centre</p><strong>Brokerage workspace registry</strong><small>Onboard and administer brokerage workspaces without entering operational data.</small></div></div><div className="platform-user"><span>{user.name}</span><button className="button quiet" onClick={onSignOut}>Sign out</button></div></header><main className="platform-main"><div className="platform-hero"><div><p className="eyebrow">External platform foundation</p><h1>Brokerage workspaces</h1><p>Registry and onboarding controls remain separate from every brokerage workspace. DNS, identity, email and processing activation are not implied.</p></div><StatusBadge value="Platform only" /></div><div className="tab-bar platform-tabs"><button className={tab === 'registry' ? 'active' : ''} onClick={() => setTab('registry')}>Workspace registry</button><button className={tab === 'onboarding' ? 'active' : ''} onClick={() => setTab('onboarding')}>Guided onboarding</button><button className={tab === 'activity' ? 'active' : ''} onClick={() => setTab('activity')}>Platform activity</button></div>{error && <InlineError message={error} onRetry={load} />}{loading ? <LoadingState label="Loading platform records…" /> : tab === 'registry' ? <PlatformRegistry workspaces={workspaces} onLifecycleChange={changeLifecycle} /> : tab === 'onboarding' ? <OnboardingWizard onCreated={(nextReceipt) => { setReceipt(nextReceipt); load(); }} receipt={receipt} /> : <PlatformActivity entries={activity} />}</main></div>;
}

function PlatformRegistry({ workspaces, onLifecycleChange }: { workspaces: BrokerageWorkspaceRecord[]; onLifecycleChange: (workspace: BrokerageWorkspaceRecord, next: string) => void }) {
  const transitions: Record<BrokerageWorkspaceRecord['lifecycleState'], BrokerageWorkspaceRecord['lifecycleState'][]> = { Draft: ['Pilot', 'Suspended'], Pilot: ['Draft', 'Active', 'Suspended'], Active: ['Suspended'], Suspended: ['Pilot', 'Active'] };
  return <section className="platform-stack"><div className="panel-heading"><div><p className="eyebrow">Durable registry</p><h2>{workspaces.length} brokerage workspace{workspaces.length === 1 ? '' : 's'}</h2></div><span className="muted">No operational records are created here.</span></div>{workspaces.length === 0 ? <EmptyState icon={Building2} title="No brokerage workspaces" body="Start guided onboarding to create the first registry record." /> : <div className="workspace-registry">{workspaces.map((workspace) => <article className="workspace-card" key={workspace.tenantId}><div className="workspace-card-heading"><div><p className="eyebrow">{workspace.tenantId}</p><h3>{workspace.tradingName}</h3><p>{workspace.legalName}</p></div><StatusBadge value={workspace.lifecycleState} /></div><dl className="definition-grid"><div><dt>Primary contact</dt><dd>{workspace.primaryContactName}<small>{workspace.primaryContactEmail}</small></dd></div><div><dt>Intended subdomain</dt><dd>{workspace.intendedSubdomain}.brokerpro.local</dd></div><div><dt>Branding</dt><dd>{workspace.branding.primaryColor} / {workspace.branding.accentColor}</dd></div><div><dt>Updated</dt><dd>{formatDate(workspace.updatedAt)}</dd></div></dl><div className="workspace-card-footer"><span className="muted">Activation dependencies outstanding</span><select aria-label={`Lifecycle for ${workspace.tradingName}`} value="" onChange={(event) => onLifecycleChange(workspace, event.target.value)}><option value="">Change lifecycle…</option>{transitions[workspace.lifecycleState].map((state) => <option key={state}>{state}</option>)}</select></div></article>)}</div>}</section>;
}

function OnboardingWizard({ onCreated, receipt }: { onCreated: (receipt: any) => void; receipt?: any }) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<any>({ legalName: '', tradingName: '', primaryContactName: '', primaryContactEmail: '', intendedSubdomain: '', primaryColor: '#000d22', accentColor: '#0F6E56', coBrandingText: 'Brokerage workspace', plannedBooks: '', initialAdministratorName: '', initialAdministratorEmail: '', initialAdministratorRole: 'Brokerage Administrator' });
  const update = (key: string, value: string) => setForm((current: any) => ({ ...current, [key]: value }));
  const steps = ['Brokerage identity', 'Branding', 'Books of business', 'Initial administrator', 'Review'];
  const next = () => {
    if (step === 0 && (!form.legalName || !form.tradingName || !form.primaryContactName || !form.primaryContactEmail || !form.intendedSubdomain)) { setError('Complete the brokerage identity fields before continuing.'); return; }
    if (step === 3 && (!form.initialAdministratorName || !form.initialAdministratorEmail)) { setError('Capture the initial administrator details before continuing.'); return; }
    setError(''); setStep((current) => Math.min(steps.length - 1, current + 1));
  };
  const submit = async () => {
    setSaving(true); setError('');
    try {
      const result = await api.createBrokerageWorkspace({ legalName: form.legalName, tradingName: form.tradingName, primaryContactName: form.primaryContactName, primaryContactEmail: form.primaryContactEmail, intendedSubdomain: form.intendedSubdomain, branding: { primaryColor: form.primaryColor, accentColor: form.accentColor, coBrandingText: form.coBrandingText }, plannedBooks: form.plannedBooks.split(',').map((item: string) => item.trim()).filter(Boolean), initialAdministratorName: form.initialAdministratorName, initialAdministratorEmail: form.initialAdministratorEmail, initialAdministratorRole: form.initialAdministratorRole });
      onCreated(result.provisioningReceipt);
    } catch (err: any) { setError(err.message || 'The onboarding record could not be committed.'); }
    finally { setSaving(false); }
  };
  if (receipt) return <section className="panel provisioning-receipt"><div className="receipt-icon"><CheckCircle2 size={28} /></div><p className="eyebrow">Immutable provisioning receipt</p><h2>{receipt.result}</h2><p>{receipt.message}</p><dl className="definition-grid"><div><dt>Receipt</dt><dd>{receipt.id}</dd></div><div><dt>Workspace ID</dt><dd>{receipt.workspaceId}</dd></div><div><dt>Correlation</dt><dd>{receipt.correlationId}</dd></div><div><dt>Activation dependencies</dt><dd>{receipt.activationDependencies.join(', ')}</dd></div></dl><Button variant="secondary" onClick={() => window.location.reload()}>Start another onboarding record</Button></section>;
  return <section className="panel onboarding-panel"><div className="stepper">{steps.map((label, index) => <button key={label} className={index === step ? 'active' : index < step ? 'complete' : ''} onClick={() => index <= step && setStep(index)}><span>{index < step ? <Check size={14} /> : index + 1}</span>{label}</button>)}</div>{error && <InlineError message={error} />}<div className="form-section onboarding-form">{step === 0 && <><h2>Brokerage identity</h2><p className="muted">Create only the platform registry record. This does not provision DNS, identity or operational data.</p><label>Legal name<input value={form.legalName} onChange={(event) => update('legalName', event.target.value)} /></label><label>Trading name<input value={form.tradingName} onChange={(event) => update('tradingName', event.target.value)} /></label><div className="two-col"><label>Primary contact<input value={form.primaryContactName} onChange={(event) => update('primaryContactName', event.target.value)} /></label><label>Contact email<input type="email" value={form.primaryContactEmail} onChange={(event) => update('primaryContactEmail', event.target.value)} /></label></div><label>Intended subdomain<input value={form.intendedSubdomain} onChange={(event) => update('intendedSubdomain', event.target.value)} placeholder="example-brokers" /><small>The intended value is recorded only. DNS is not configured.</small></label></>}{step === 1 && <><h2>Branding</h2><p className="muted">Save the intended visual identity for the future brokerage workspace.</p><div className="two-col"><label>Primary colour<input type="color" value={form.primaryColor} onChange={(event) => update('primaryColor', event.target.value)} /></label><label>Accent colour<input type="color" value={form.accentColor} onChange={(event) => update('accentColor', event.target.value)} /></label></div><label>Co-branding text<input value={form.coBrandingText} onChange={(event) => update('coBrandingText', event.target.value)} /></label></>}{step === 2 && <><h2>Books of business</h2><p className="muted">Capture the intended setup plan. No book record is created until a brokerage administrator confirms it in the workspace.</p><label>Planned books, comma separated<textarea value={form.plannedBooks} onChange={(event) => update('plannedBooks', event.target.value)} placeholder="Commercial property, Fleet" /></label></>}{step === 3 && <><h2>Initial administrator</h2><p className="muted">Record the intended administrator for follow-up. An invitation is not sent from this control centre.</p><label>Name<input value={form.initialAdministratorName} onChange={(event) => update('initialAdministratorName', event.target.value)} /></label><label>Email<input type="email" value={form.initialAdministratorEmail} onChange={(event) => update('initialAdministratorEmail', event.target.value)} /></label><label>Intended role<input value={form.initialAdministratorRole} onChange={(event) => update('initialAdministratorRole', event.target.value)} /></label></>}{step === 4 && <><h2>Review and commit</h2><p className="callout"><Info size={16} /> Committing creates a durable brokerage registry record and an immutable receipt. It does not activate the workspace.</p><dl className="definition-grid"><div><dt>Brokerage</dt><dd>{form.tradingName}<small>{form.legalName}</small></dd></div><div><dt>Primary contact</dt><dd>{form.primaryContactName}<small>{form.primaryContactEmail}</small></dd></div><div><dt>Subdomain</dt><dd>{form.intendedSubdomain}.brokerpro.local</dd></div><div><dt>Initial administrator</dt><dd>{form.initialAdministratorName}<small>{form.initialAdministratorEmail}</small></dd></div></dl></>}</div><div className="form-navigation">{step > 0 && <Button variant="secondary" onClick={() => setStep((current) => current - 1)}><ArrowLeft size={16} /> Previous</Button>}{step < steps.length - 1 ? <Button onClick={next}>Continue <ArrowRight size={16} /></Button> : <Button onClick={submit} disabled={saving}>{saving ? 'Committing…' : 'Commit onboarding record'} <CheckCircle2 size={16} /></Button>}</div></section>;
}

function PlatformActivity({ entries }: { entries: PlatformActivityEntry[] }) {
  return <section className="panel"><div className="panel-heading"><div><p className="eyebrow">Append-only ledger</p><h2>Platform activity</h2></div><span className="muted">Lifecycle and registry changes only</span></div>{entries.length === 0 ? <EmptyState icon={ClipboardList} title="No platform activity yet" body="Workspace creation and lifecycle changes will be recorded here." /> : <div className="timeline">{entries.map((entry) => <div className="timeline-event" key={entry.id}><span className="timeline-marker" /><div><strong>{entry.action}</strong><p>{entry.details}</p><small>{entry.actorName} · {formatDate(entry.timestamp)} · {entry.workspaceId} · {entry.correlationId}</small></div></div>)}</div>}</section>;
}

function NotificationDrawer({ notifications, onClose, onRefresh, navigate, setSelectedQuoteId, setSelectedClaimId }: any) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); return; }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')) as HTMLElement[];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); openerRef.current?.focus(); };
  }, []);
  const markRead = async (notification: NotificationItem) => { if (notification.unread) { await api.markNotificationRead(notification.id); await onRefresh(); } };
  return <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><aside ref={drawerRef} className="notification-drawer" role="dialog" aria-modal="true" aria-labelledby="notification-drawer-title"><div className="modal-heading"><div><p className="eyebrow">BrokerPro activity</p><h2 id="notification-drawer-title">Notifications</h2></div><button ref={closeRef} className="icon-button" aria-label="Close notifications" onClick={onClose}><X size={18} /></button></div>{notifications.length === 0 ? <EmptyState icon={Bell} title="No notifications" body="Operational notifications will appear here after real BrokerPro state changes." /> : <div className="notification-list">{notifications.map((item: NotificationItem) => <button className={`notification-row ${item.unread ? 'unread' : ''}`} key={item.id} onClick={() => { markRead(item); if (item.linkedType === 'quote') { setSelectedQuoteId(item.linkedRef); navigate('quote-detail'); } if (item.linkedType === 'claim') { setSelectedClaimId(item.linkedRef); navigate('claim-detail'); } }}><span className="notification-icon"><Bell size={15} /></span><span><strong>{item.title}</strong><small>{item.description}</small><time>{formatDate(item.time)}</time></span></button>)}</div>}<Button variant="secondary" onClick={async () => { await api.markAllNotificationsRead(); await onRefresh(); }}>Mark all as read</Button></aside></div>;
}

function ScreenRouter({ screen, workspace, user, navigate, refresh, selectedClientId, setSelectedClientId, selectedPolicyId, setSelectedPolicyId, selectedQuoteId, setSelectedQuoteId, selectedClaimId, setSelectedClaimId }: any) {
  const common = { workspace, user, navigate, refresh };
  if (screen === 'dashboard') return <DashboardScreen {...common} />;
  if (screen === 'actions-required') return <ActionsScreen {...common} setSelectedQuoteId={setSelectedQuoteId} setSelectedClaimId={setSelectedClaimId} setSelectedPolicyId={setSelectedPolicyId} />;
  if (screen === 'clients') return <ClientsScreen {...common} openClient={(id: string) => { setSelectedClientId(id); navigate('client-detail'); }} />;
  if (screen === 'client-detail') return <ClientDetailScreen {...common} clientId={selectedClientId} setSelectedPolicyId={setSelectedPolicyId} setSelectedQuoteId={setSelectedQuoteId} setSelectedClaimId={setSelectedClaimId} back={() => navigate('clients')} />;
  if (screen === 'policies') return <PoliciesScreen {...common} openPolicy={(id: string) => { setSelectedPolicyId(id); navigate('policy-detail'); }} />;
  if (screen === 'policy-detail') return <PolicyDetailScreen {...common} policyId={selectedPolicyId} back={() => navigate('policies')} />;
  if (screen === 'quotes') return <QuotesScreen {...common} openQuote={(id: string) => { setSelectedQuoteId(id); navigate('quote-detail'); }} />;
  if (screen === 'new-quote') return <DraftScreen {...common} kind="quote" onComplete={(id: string) => { setSelectedQuoteId(id); navigate('quote-detail'); }} />;
  if (screen === 'quote-detail') return <QuoteDetailScreen {...common} quoteId={selectedQuoteId} back={() => navigate('quotes')} />;
  if (screen === 'claims') return <ClaimsScreen {...common} openClaim={(id: string) => { setSelectedClaimId(id); navigate('claim-detail'); }} />;
  if (screen === 'fnol-claim') return <DraftScreen {...common} kind="claim" onComplete={(id: string) => { setSelectedClaimId(id); navigate('claim-detail'); }} />;
  if (screen === 'claim-detail') return <ClaimDetailScreen {...common} claimId={selectedClaimId} back={() => navigate('claims')} />;
  if (screen === 'documents') return <DocumentsScreen {...common} />;
  if (screen === 'communications') return <CommunicationsScreen {...common} />;
  if (screen === 'exchange') return <ExchangeScreen {...common} />;
  if (screen === 'brokerage-admin') return <AdminScreen {...common} />;
  return <DashboardScreen {...common} />;
}

function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: React.ReactNode }) {
  return <div className="page-header"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

function StatCard({ label, value, hint, icon: Icon }: { label: string; value: number | string; hint?: string; icon: typeof Home }) {
  return <div className="stat-card"><div className="stat-icon"><Icon size={17} /></div><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>;
}

function DashboardScreen({ workspace, user, navigate, refresh }: any) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dueToday = workspace.actions.filter((item: ActionRequiredItem) => item.dueDate && new Date(item.dueDate).toDateString() === today.toDateString()).length;
  const overdue = workspace.actions.filter((item: ActionRequiredItem) => item.dueDate && new Date(item.dueDate) < today).length;
  const openQuotes = workspace.quotes.filter((item: Quote) => !['Closed', 'Declined', 'Accepted'].includes(item.status)).length;
  const openClaims = workspace.claims.filter((item: Claim) => item.status !== 'Closed').length;
  const renewals = workspace.policies.filter((item: PolicyRecord) => item.renewalDate && new Date(item.renewalDate).getTime() - Date.now() <= 60 * 86400000 && new Date(item.renewalDate).getTime() >= Date.now()).length;
  const awaiting = workspace.quotes.filter((item: Quote) => /awaiting/i.test(item.status)).length + workspace.claims.filter((item: Claim) => /awaiting/i.test(item.status)).length;
  const attention = workspace.actions.slice(0, 4);
  return <div className="content-stack"><PageHeader eyebrow="Home dashboard" title={`Good day, ${user.name.split(' ')[0]}`} description="A live view of work recorded in BrokerPro for your permitted books." actions={<><Button variant="secondary" onClick={() => navigate('clients')}><Plus size={16} /> Add client</Button><Button onClick={() => navigate('new-quote')}><Plus size={16} /> Start new quote</Button><Button variant="secondary" onClick={() => navigate('fnol-claim')}><Plus size={16} /> Record FNOL</Button></>} />
    <div className="stat-grid"><StatCard label="Actions due today" value={dueToday} icon={CalendarDays} /><StatCard label="Overdue actions" value={overdue} icon={Clock3} /><StatCard label="Open quote records" value={openQuotes} icon={FileText} /><StatCard label="Open claim records" value={openClaims} icon={BriefcaseBusiness} /><StatCard label="Renewals within 60 days" value={renewals} icon={ShieldCheck} /><StatCard label="Awaiting broker information" value={awaiting} icon={Info} /></div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-heading"><div><p className="eyebrow">Priority queue</p><h2>Needs attention</h2></div><button className="link-button" onClick={() => navigate('actions-required')}>View all <ArrowRight size={14} /></button></div>{attention.length === 0 ? <EmptyState icon={CheckCircle2} title="You have no actions requiring attention" body="New actions will appear here when BrokerPro records a due item." /> : <div className="attention-list">{attention.map((item: ActionRequiredItem) => <button key={item.id} onClick={() => navigate(item.recordType.toLowerCase().includes('claim') ? 'claims' : 'quotes')}><span className={`priority-dot ${item.priority === 'Urgent' ? 'urgent' : ''}`} /><span><strong>{item.nextActionText}</strong><small>{item.clientEntity} · {item.recordId}</small></span><StatusBadge value={item.priority} /></button>)}</div>}</section><section className="panel"><div className="panel-heading"><div><p className="eyebrow">BrokerPro events</p><h2>Recent activity</h2></div><button className="icon-button" aria-label="Refresh activity" onClick={refresh}><RefreshCw size={16} /></button></div>{workspace.activities.length === 0 ? <EmptyState icon={Activity} title="No activity yet" body="Recorded quotes, FNOLs, document uploads and local status changes will appear here." /> : <ActivityTimeline events={workspace.activities.slice(0, 5)} />}</section></div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-heading"><div><p className="eyebrow">Quote register</p><h2>Quotes in progress</h2></div><button className="link-button" onClick={() => navigate('quotes')}>Open quotes <ArrowRight size={14} /></button></div><RecordPreview items={workspace.quotes.filter((item: Quote) => !['Closed', 'Declined'].includes(item.status)).slice(0, 4)} emptyTitle="No quote records yet" emptyBody="Start a quote to create the first BrokerPro draft." type="quote" navigate={navigate} /></section><section className="panel"><div className="panel-heading"><div><p className="eyebrow">FNOL register</p><h2>Claims in progress</h2></div><button className="link-button" onClick={() => navigate('claims')}>Open claims <ArrowRight size={14} /></button></div><RecordPreview items={workspace.claims.filter((item: Claim) => item.status !== 'Closed').slice(0, 4)} emptyTitle="No claim records yet" emptyBody="Record an FNOL when a client reports an incident." type="claim" navigate={navigate} /></section></div>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">Future feed</p><h2>Upcoming renewals</h2></div><StatusBadge value={workspace.policies.length ? `${renewals} in window` : 'Integration Not Configured'} /></div>{workspace.policies.length === 0 ? <EmptyState icon={ShieldCheck} title="No policy records are available in BrokerPro yet" body="Policy status integration is not configured." action={<Button variant="quiet" onClick={() => navigate('policies')}>View policies</Button>} /> : <RecordPreview items={workspace.policies.filter((item: PolicyRecord) => renewals > 0 && item.renewalDate).slice(0, 4)} emptyTitle="No renewals in the next 60 days" emptyBody="The policy feed has no renewal records in the configured window." type="policy" navigate={navigate} />}</section>
  </div>;
}

function RecordPreview({ items, emptyTitle, emptyBody, type, navigate }: any) {
  if (items.length === 0) return <EmptyState title={emptyTitle} body={emptyBody} />;
  return <div className="record-preview">{items.map((item: any) => <button key={item.id} onClick={() => navigate(type === 'quote' ? 'quotes' : type === 'claim' ? 'claims' : 'policies')}><span><strong>{item.id}</strong><small>{item.clientName || item.clientId || item.policyNumber || 'Linked record'}</small></span><StatusBadge value={item.status} /><ChevronRight size={15} /></button>)}</div>;
}

function ActivityTimeline({ events }: { events: ActivityEvent[] }) {
  return <div className="timeline">{events.map((event) => <div className="timeline-event" key={event.id}><span className="timeline-marker" /><div><strong>{event.eventType}</strong><p>{event.description}</p><small>{event.actorDisplayName} · {formatDate(event.timestamp)} · {event.source}</small></div></div>)}</div>;
}

function ActionsScreen({ workspace, user, navigate, refresh, setSelectedQuoteId, setSelectedClaimId, setSelectedPolicyId }: any) {
  const [filter, setFilter] = useState('All permitted actions'); const [error, setError] = useState('');
  const [ownerEdits, setOwnerEdits] = useState<Record<string, string>>({}); const [savingId, setSavingId] = useState('');
  const actions = workspace.actions.filter((item: ActionRequiredItem) => { const due = item.dueDate ? new Date(item.dueDate) : null; const now = new Date(); if (filter === 'My actions' && item.owner !== user.name) return false; if (filter === 'Urgent' && item.priority !== 'Urgent') return false; if (filter === 'Due today' && (!due || due.toDateString() !== now.toDateString())) return false; if (filter === 'Overdue' && (!due || due >= now)) return false; if (filter === 'Quote' && !item.recordType.toLowerCase().includes('quote')) return false; if (filter === 'Claim' && !item.recordType.toLowerCase().includes('claim')) return false; if (filter === 'Policy / renewal' && !/policy|renewal/i.test(item.recordType)) return false; if (filter === 'Document pending' && item.exceptionCategory !== 'Document Pending') return false; if (filter === 'Integration not configured' && item.exceptionCategory !== 'Integration Not Configured') return false; return true; });
  const reassign = async (item: ActionRequiredItem) => { const owner = ownerEdits[item.id]; if (!owner || owner === item.owner) return; setSavingId(item.id); setError(''); try { await api.reassignAction(item.id, owner); await refresh(); } catch (err: any) { setError(err.message || 'Reassignment failed.'); } finally { setSavingId(''); } };
  return <div className="content-stack"><PageHeader eyebrow="Operational queue" title="Actions Required" description="One queue for real work items returned by BrokerPro." actions={<Button variant="secondary" onClick={refresh}><RefreshCw size={16} /> Refresh</Button>} />{error && <InlineError message={error} />}
    <div className="filter-bar"><SlidersHorizontal size={16} /><label className="sr-only" htmlFor="action-filter">Action filter</label><select id="action-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>{['My actions', 'All permitted actions', 'Urgent', 'Due today', 'Overdue', 'Quote', 'Claim', 'Policy / renewal', 'Document pending', 'Integration not configured'].map((item) => <option key={item}>{item}</option>)}</select><span className="filter-result">{actions.length} visible</span></div>
    <section className="panel table-panel">{actions.length === 0 ? <EmptyState icon={CheckCircle2} title="You have no actions requiring attention" body="Try another filter or continue working from a local BrokerPro workflow." /> : <div className="responsive-table"><table><thead><tr><th>Action</th><th>Record</th><th>Client / book</th><th>Priority</th><th>Due</th><th>Owner</th><th>Next action</th></tr></thead><tbody>{actions.map((item: ActionRequiredItem) => <tr key={item.id}><td><strong>{item.id}</strong><small>{item.bottleneck}</small></td><td><button className="table-link" onClick={() => { if (item.recordType.toLowerCase().includes('claim')) { setSelectedClaimId(item.recordId); navigate('claim-detail'); } else if (item.recordType.toLowerCase().includes('policy')) { setSelectedPolicyId(item.recordId); navigate('policy-detail'); } else { setSelectedQuoteId(item.recordId); navigate('quote-detail'); } }}>{item.recordId}</button><small>{item.recordType}</small></td><td>{item.clientEntity}<small>{item.bookOfBusinessId || '—'}</small></td><td><StatusBadge value={item.priority} /></td><td>{item.dueDate ? formatDateOnly(item.dueDate) : 'Not set'}</td><td><select aria-label={`Reassign ${item.id}`} value={ownerEdits[item.id] || item.owner} onChange={(e) => setOwnerEdits({ ...ownerEdits, [item.id]: e.target.value })}>{workspace.staff.filter((member: StaffMember) => member.status === 'Active').map((member: StaffMember) => <option key={member.id} value={member.name}>{member.name}</option>)}</select>{ownerEdits[item.id] && ownerEdits[item.id] !== item.owner && <button className="micro-button" disabled={savingId === item.id} onClick={() => reassign(item)}>{savingId === item.id ? 'Saving…' : 'Confirm'}</button>}</td><td>{item.nextActionText}<small>{formatDate(item.createdDate)}</small></td></tr>)}</tbody></table></div>}</section>
  </div>;
}

function ClientsScreen({ workspace, navigate, openClient, refresh }: any) {
  const [query, setQuery] = useState(''); const [book, setBook] = useState('all'); const [owner, setOwner] = useState('all'); const [active, setActive] = useState('all'); const [showAdd, setShowAdd] = useState(false);
  const visible = workspace.clients.filter((item: any) => `${item.name} ${item.id} ${item.primaryContact}`.toLowerCase().includes(query.toLowerCase()) && (book === 'all' || item.bookOfBusinessId === book) && (owner === 'all' || item.owner === owner) && (active === 'all' || (active === 'active' ? item.active !== false : item.active === false)));
  const exportVisible = () => { const blob = new Blob([JSON.stringify(visible, null, 2)], { type: 'application/json' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'visible-client-list.json'; link.click(); URL.revokeObjectURL(link.href); };
  return <div className="content-stack"><PageHeader eyebrow="Portfolio" title="Clients" description="Search and work only with clients returned to your current brokerage state." actions={<><Button variant="secondary" onClick={exportVisible}><Download size={16} /> Export visible client list</Button><Button onClick={() => setShowAdd(true)}><Plus size={16} /> Add client</Button></>} /><div className="filter-bar filters-wide"><div className="field-with-icon"><Search size={16} /><input aria-label="Search clients" placeholder="Search name, client reference or contact" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select aria-label="Filter by book" value={book} onChange={(e) => setBook(e.target.value)}><option value="all">All books</option>{workspace.books.map((item: BookOfBusiness) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select aria-label="Filter by owner" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="all">All owners</option>{workspace.staff.map((item: StaffMember) => <option key={item.id} value={item.name}>{item.name}</option>)}</select><select aria-label="Filter by active state" value={active} onChange={(e) => setActive(e.target.value)}><option value="all">All status</option><option value="active">Active</option><option value="inactive">Inactive</option></select></div><section className="panel table-panel">{visible.length === 0 ? <EmptyState icon={Users} title="No client records yet" body="Add a client to create the first BrokerPro portfolio record." action={<Button onClick={() => setShowAdd(true)}><Plus size={16} /> Add client</Button>} /> : <div className="responsive-table"><table><thead><tr><th>Client</th><th>Primary contact</th><th>Open quotes</th><th>Open claims</th><th>Next action</th><th>Last activity</th></tr></thead><tbody>{visible.map((item: any) => <tr key={item.id} className="clickable-row" onClick={() => openClient(item.id)}><td><strong>{item.name}</strong><small>{item.id} · {item.type || 'Industry not set'}</small></td><td>{item.primaryContact || 'Not set'}<small>{item.email || item.contactRole || 'No contact details'}</small></td><td>{item.openQuotesCount || 0}</td><td>{item.openClaimsCount || 0}</td><td>{item.nextAction || 'No next action recorded'}</td><td>{formatDate(item.lastActivity)}</td></tr>)}</tbody></table></div>}</section>{showAdd && <AddClientModal books={workspace.books} onClose={() => setShowAdd(false)} onSaved={async () => { setShowAdd(false); await refresh(); }} />}</div>;
}

function AddClientModal({ books, onClose, onSaved }: any) {
  const [form, setForm] = useState<any>({ name: '', primaryContact: '', email: '', phone: '', type: 'Commercial', bookOfBusinessId: books[0]?.id || '' }); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setSaving(true); setError(''); try { await api.createClient({ ...form, policyCount: 0, openQuotesCount: 0, openClaimsCount: 0, nextAction: '' }); await onSaved(); } catch (err: any) { setError(err.message); } finally { setSaving(false); } };
  return <Modal title="Add client" onClose={onClose}><form className="stack-form" onSubmit={submit}><label>Client name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label><label>Primary contact<input value={form.primaryContact} onChange={(e) => setForm({ ...form, primaryContact: e.target.value })} /></label><div className="two-col"><label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label><label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label></div><label>Book of business<select required value={form.bookOfBusinessId} onChange={(e) => setForm({ ...form, bookOfBusinessId: e.target.value })}>{books.map((book: BookOfBusiness) => <option key={book.id} value={book.id}>{book.name}</option>)}</select></label>{error && <InlineError message={error} />}<div className="modal-actions"><Button variant="secondary" type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save client'}</Button></div></form></Modal>;
}

function ClientDetailScreen({ workspace, clientId, back, navigate, setSelectedPolicyId, setSelectedQuoteId, setSelectedClaimId }: any) {
  const client = workspace.clients.find((item: Client) => item.id === clientId); const [tab, setTab] = useState('Overview');
  if (!client) return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to clients</Button><EmptyState icon={Users} title="Client not found" body="The selected client is not available in the current client state." /></div>;
  const quotes = workspace.quotes.filter((item: Quote) => item.clientName === client.name); const claims = workspace.claims.filter((item: Claim) => item.clientName === client.name); const policies = workspace.policies.filter((item: PolicyRecord) => item.clientId === client.id); const documents = workspace.documents.filter((item: DocumentItem) => item.linkedRef === client.id || quotes.some((quote) => quote.id === item.linkedRef) || claims.some((claim) => claim.id === item.linkedRef)); const activity = workspace.activities.filter((item: ActivityEvent) => item.linkedRef === client.id || quotes.some((quote) => quote.id === item.linkedRef) || claims.some((claim) => claim.id === item.linkedRef));
  return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to clients</Button><section className="record-hero"><div><p className="eyebrow">Client 360 · {client.id}</p><h1>{client.name}</h1><p>{client.type || 'Industry not set'} · {client.owner || 'Relationship owner not set'}</p></div><StatusBadge value={client.active === false ? 'Inactive' : 'Active'} /></section><div className="tab-bar">{['Overview', 'Contacts', 'Policies', 'Quotes', 'Claims', 'Documents', 'Activity'].map((item) => <button className={tab === item ? 'active' : ''} key={item} onClick={() => setTab(item)}>{item}</button>)}</div>{tab === 'Overview' && <div className="detail-grid"><section className="panel"><p className="eyebrow">Identity</p><h2>{client.name}</h2><dl className="definition-grid"><div><dt>Industry</dt><dd>{client.type || 'Not set'}</dd></div><div><dt>Primary contact</dt><dd>{client.primaryContact || 'Not set'}</dd></div><div><dt>Relationship owner</dt><dd>{client.owner || 'Not set'}</dd></div><div><dt>Assigned book</dt><dd>{client.bookOfBusinessId || 'Not set'}</dd></div></dl></section><section className="panel"><p className="eyebrow">Workload</p><dl className="definition-grid"><div><dt>Open operational items</dt><dd>{(client.openQuotesCount || 0) + (client.openClaimsCount || 0)}</dd></div><div><dt>Next required action</dt><dd>{client.nextAction || 'No action recorded'}</dd></div><div><dt>Last BrokerPro activity</dt><dd>{formatDate((client as any).lastActivity)}</dd></div><div><dt>Renewal</dt><dd>{formatDateOnly(client.renewalDate)}</dd></div></dl></section></div>}{tab === 'Contacts' && <section className="panel"><EmptyState icon={Users} title={client.primaryContact ? 'Primary contact' : 'No contacts recorded'} body={client.primaryContact ? `${client.primaryContact}${client.contactRole ? ` · ${client.contactRole}` : ''}${client.email ? ` · ${client.email}` : ''}` : 'Add contact information to this client record.'} /></section>}{tab === 'Policies' && <RelatedRecords items={policies} empty="No policy records linked to this client." onOpen={(id: string) => { setSelectedPolicyId(id); navigate('policy-detail'); }} />}{tab === 'Quotes' && <RelatedRecords items={quotes} empty="No quote records linked to this client." onOpen={(id: string) => { setSelectedQuoteId(id); navigate('quote-detail'); }} />}{tab === 'Claims' && <RelatedRecords items={claims} empty="No claim records linked to this client." onOpen={(id: string) => { setSelectedClaimId(id); navigate('claim-detail'); }} />}{tab === 'Documents' && <RelatedRecords items={documents} empty="No documents linked to this client." />}{tab === 'Activity' && <section className="panel">{activity.length ? <ActivityTimeline events={activity} /> : <EmptyState icon={Activity} title="No activity recorded" body="Client activity will appear after a real BrokerPro event." />}</section>}</div>;
}

function RelatedRecords({ items, empty, onOpen }: any) { return <section className="panel">{items.length === 0 ? <EmptyState icon={LayoutList} title={empty} body="Related records are filtered to the selected client." /> : <div className="related-list">{items.map((item: any) => <button key={item.id} onClick={() => onOpen?.(item.id)}><span><strong>{item.id}</strong><small>{item.name || item.clientName || item.policyNumber || item.linkedRef}</small></span><StatusBadge value={item.status || item.visibilityStatus} /><ChevronRight size={15} /></button>)}</div>}</section>; }

function PoliciesScreen({ workspace, openPolicy }: any) { const [query, setQuery] = useState(''); const [status, setStatus] = useState('all'); const filtered = workspace.policies.filter((item: PolicyRecord) => `${item.policyNumber} ${item.productLine} ${item.insurerDisplayName}`.toLowerCase().includes(query.toLowerCase()) && (status === 'all' || item.status === status)); return <div className="content-stack"><PageHeader eyebrow="Read-only portfolio" title="Policies" description="Prepared for a future neutral policy status feed." /><div className="filter-bar"><div className="field-with-icon"><Search size={16} /><input aria-label="Search policies" placeholder="Search policy number, product or insurer" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select aria-label="Policy status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All statuses</option>{['Active', 'Pending Renewal', 'Lapsed', 'Cancelled'].map((item) => <option key={item}>{item}</option>)}</select></div><section className="panel table-panel">{filtered.length === 0 ? <EmptyState icon={ShieldCheck} title="No policy records are available in BrokerPro yet" body="Policy status integration is not configured." /> : <div className="responsive-table"><table><thead><tr><th>Policy</th><th>Client</th><th>Product / insurer</th><th>Status</th><th>Renewal</th><th>Source</th></tr></thead><tbody>{filtered.map((item: PolicyRecord) => <tr className="clickable-row" key={item.id} onClick={() => openPolicy(item.id)}><td><strong>{item.policyNumber}</strong><small>{item.id}</small></td><td>{item.clientId}</td><td>{item.productLine}<small>{item.insurerDisplayName || 'Insurer not set'}</small></td><td><StatusBadge value={item.status} /></td><td>{formatDateOnly(item.renewalDate)}</td><td><StatusBadge value={item.sourceState} /></td></tr>)}</tbody></table></div>}</section></div>; }

function PolicyDetailScreen({ workspace, policyId, back }: any) { const policy = workspace.policies.find((item: PolicyRecord) => item.id === policyId); if (!policy) return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to policies</Button><EmptyState icon={ShieldCheck} title="Policy not found" body="The selected policy is not available in the current policy state." /></div>; const linkedClaims = workspace.claims.filter((claim: Claim) => claim.policyRefProvided === policy.policyNumber); const linkedDocs = workspace.documents.filter((doc: DocumentItem) => doc.linkedRef === policy.id || doc.linkedRef === policy.policyNumber); const days = policy.renewalDate ? Math.ceil((new Date(policy.renewalDate).getTime() - Date.now()) / 86400000) : null; return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to policies</Button><section className="record-hero"><div><p className="eyebrow">Policy detail · {policy.id}</p><h1>{policy.policyNumber}</h1><p>{policy.productLine} · linked client {policy.clientId}</p></div><StatusBadge value={policy.status} /></section><div className="detail-grid"><section className="panel"><p className="eyebrow">Summary</p><dl className="definition-grid"><div><dt>Insurer</dt><dd>{policy.insurerDisplayName || 'Not set'}</dd></div><div><dt>Inception</dt><dd>{formatDateOnly(policy.inceptionDate)}</dd></div><div><dt>Renewal</dt><dd>{formatDateOnly(policy.renewalDate)}{days !== null && <small> ({days >= 0 ? `${days} days` : 'past renewal'})</small>}</dd></div><div><dt>Source</dt><dd>{policy.sourceState}<small>{formatDate(policy.sourceUpdatedAt)}</small></dd></div></dl></section><section className="panel"><p className="eyebrow">Linked records</p><RelatedRecords items={[...linkedClaims, ...linkedDocs]} empty="No claims or documents linked to this policy." /></section></div><section className="panel"><p className="eyebrow">Coverage sections</p><EmptyState icon={ShieldCheck} title="No coverage sections returned" body="Coverage details will appear here only when the policy feed returns them." /></section></div>; }

function QuotesScreen({ workspace, navigate, openQuote }: any) { const [query, setQuery] = useState(''); const [status, setStatus] = useState('all'); const filtered = workspace.quotes.filter((item: Quote) => `${item.id} ${item.clientName} ${item.productLine}`.toLowerCase().includes(query.toLowerCase()) && (status === 'all' || item.status === status)); return <div className="content-stack"><PageHeader eyebrow="Transaction register" title="Quotes" description="Quote records stay local until a real processing integration acknowledges them." actions={<Button onClick={() => navigate('new-quote')}><Plus size={16} /> Start new quote</Button>} /><div className="filter-bar"><div className="field-with-icon"><Search size={16} /><input aria-label="Search quotes" placeholder="Search quote reference, client or product" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select aria-label="Quote status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All statuses</option>{quoteStatuses.map((item) => <option key={item}>{item}</option>)}</select></div><section className="panel table-panel">{filtered.length === 0 ? <EmptyState icon={FileText} title="No quote records yet" body="Start a quote to create the first BrokerPro draft." action={<Button onClick={() => navigate('new-quote')}><Plus size={16} /> Start new quote</Button>} /> : <div className="responsive-table"><table><thead><tr><th>Quote</th><th>Client</th><th>Product</th><th>Status</th><th>Last activity</th></tr></thead><tbody>{filtered.map((item: Quote) => <tr className="clickable-row" key={item.id} onClick={() => openQuote(item.id)}><td><strong>{item.id}</strong><small>{item.submissionLedgerRef?.submissionId || 'No receipt yet'}</small></td><td>{item.clientName || 'Client not set'}</td><td>{item.productLine || 'Product not set'}</td><td><StatusBadge value={item.status} /></td><td>{formatDate(item.lastActivity)}</td></tr>)}</tbody></table></div>}</section></div>; }

function DraftScreen({ workspace, user, kind, onComplete }: any) {
  const isQuote = kind === 'quote';
  const [step, setStep] = useState(0);
  const [draftId, setDraftId] = useState<string>();
  const [version, setVersion] = useState<number>();
  const draftIdRef = useRef<string>();
  const versionRef = useRef<number>();
  const saveSequenceRef = useRef(0);
  const saveAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const skipNextSaveRef = useRef(false);
  const [saveState, setSaveState] = useState('Not started');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<any>({ type: kind, clientName: '', bookOfBusinessId: workspace.books[0]?.id || '', productLine: '', contact: '', riskProfile: 'Standard', annualTurnover: '', sumInsured: '', incidentType: '', dateOfIncident: '', incidentSummary: '', policyRefProvided: '', parties: '', checklist: [] });
  const draft = workspace.drafts.find((item: DraftItem) => item.type === kind);

  useEffect(() => () => {
    mountedRef.current = false;
    saveSequenceRef.current += 1;
    saveAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!draft || draftIdRef.current) return;
    draftIdRef.current = draft.id;
    versionRef.current = draft.version;
    skipNextSaveRef.current = true;
    setDraftId(draft.id);
    setVersion(draft.version);
    setForm((current: any) => ({ ...current, ...draft.data }));
  }, [draft]);

  const meaningful = Boolean(form.clientName || form.productLine || form.incidentSummary || form.dateOfIncident);
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (!meaningful || !form.bookOfBusinessId) return;
    const sequence = ++saveSequenceRef.current;
    saveAbortRef.current?.abort();
    const controller = new AbortController();
    saveAbortRef.current = controller;
    const payload = JSON.parse(JSON.stringify(form));
    const idAtSchedule = draftIdRef.current;
    const versionAtSchedule = versionRef.current;
    setSaveState('Saving');
    const timer = window.setTimeout(async () => {
      try {
        const saved = await api.saveDraft({
          id: idAtSchedule,
          type: kind,
          title: isQuote ? `Quote draft — ${form.clientName || 'Untitled client'}` : `FNOL draft — ${form.clientName || 'Untitled client'}`,
          clientName: form.clientName,
          bookOfBusinessId: form.bookOfBusinessId,
          data: payload,
          version: idAtSchedule ? (versionAtSchedule || 0) + 1 : undefined,
        }, controller.signal);
        if (controller.signal.aborted || sequence !== saveSequenceRef.current || !mountedRef.current) return;
        draftIdRef.current = saved.id;
        versionRef.current = saved.version;
        setDraftId(saved.id);
        setVersion(saved.version);
        setSaveState('Saved');
        setError('');
      } catch (err: any) {
        if (controller.signal.aborted || sequence !== saveSequenceRef.current || !mountedRef.current) return;
        setSaveState(err.status === 409 ? 'Version conflict' : 'Save failed');
        setError(err.message || 'Draft save failed. Your entered data remains on this screen.');
      }
    }, 650);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [form, meaningful, kind, isQuote]);

  const update = (key: string, value: any) => setForm((current: any) => ({ ...current, [key]: value }));
  const submit = async () => { if (!form.clientName || !form.bookOfBusinessId || (isQuote ? !form.productLine : !form.dateOfIncident || !form.incidentSummary)) { setError(isQuote ? 'Client, book and product are required before recording the quote.' : 'Client, incident date and incident summary are required before recording the FNOL.'); return; } setSubmitting(true); setError(''); try { if (isQuote) { const result = await api.submitQuote({ ...form, premium: Number(form.premium || 0), annualTurnover: form.annualTurnover ? Number(form.annualTurnover) : undefined, sumInsured: form.sumInsured ? Number(form.sumInsured) : undefined }); if (draftIdRef.current) await api.deleteDraft(draftIdRef.current); onComplete(result.quote.id); } else { const result = await api.submitClaim({ ...form, valueZAR: form.valueZAR ? Number(form.valueZAR) : 0 }); if (draftIdRef.current) await api.deleteDraft(draftIdRef.current); onComplete(result.claim.id); } } catch (err: any) { setError(err.message || 'Record submission failed.'); } finally { setSubmitting(false); } };
  const deleteDraft = async () => { if (!draftIdRef.current || !window.confirm('Delete this draft? Entered data will be removed from BrokerPro.')) return; saveSequenceRef.current += 1; saveAbortRef.current?.abort(); try { await api.deleteDraft(draftIdRef.current); draftIdRef.current = undefined; versionRef.current = undefined; setDraftId(undefined); setVersion(undefined); setSaveState('Not started'); setForm({ type: kind, clientName: '', bookOfBusinessId: workspace.books[0]?.id || '', productLine: '', contact: '', riskProfile: 'Standard', annualTurnover: '', sumInsured: '', incidentType: '', dateOfIncident: '', incidentSummary: '', policyRefProvided: '', parties: '', checklist: [] }); } catch (err: any) { setError(err.message); } };
  const steps = isQuote ? ['Client and contact', 'Risk basics', 'Product and cover', 'Supporting documents', 'Review', 'Record submission'] : ['Client and policy reference', 'Incident details', 'Parties and contacts', 'Evidence checklist', 'Document upload', 'Review', 'Record FNOL'];
  return <div className="content-stack"><PageHeader eyebrow={isQuote ? 'Quote workspace' : 'FNOL workspace'} title={isQuote ? 'New quote / draft' : 'New FNOL / draft'} description="Autosave is connected to the BrokerPro draft API. Server errors remain visible and do not discard local form state." actions={<div className="save-indicator"><span className={`save-dot ${saveState.toLowerCase().replaceAll(' ', '-')}`} />{saveState}{draftId && <><span>· {draftId} · v{version}</span><button className="icon-button" aria-label="Delete draft" onClick={deleteDraft}><Trash2 size={15} /></button></>}</div>} />
    <div className="stepper">{steps.map((label: string, index: number) => <button key={label} className={index === step ? 'active' : index < step ? 'complete' : ''} onClick={() => index <= step && setStep(index)}><span>{index < step ? <Check size={14} /> : index + 1}</span>{label}</button>)}</div>{error && <InlineError message={error} />}
    <section className="panel form-panel">{isQuote ? <QuoteDraftFields step={step} form={form} update={update} books={workspace.books} clients={workspace.clients} /> : <ClaimDraftFields step={step} form={form} update={update} books={workspace.books} clients={workspace.clients} />}{step < steps.length - 1 && <div className="form-navigation"><Button variant="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Previous</Button><Button onClick={() => setStep(step + 1)}>Continue <ArrowRight size={16} /></Button></div>}{step === steps.length - 1 && <div className="form-navigation"><Button variant="secondary" onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Previous</Button><Button onClick={submit} disabled={submitting}>{submitting ? 'Recording…' : isQuote ? 'Record quote in BrokerPro' : 'Record FNOL in BrokerPro'} <CheckCircle2 size={16} /></Button></div>}</section></div>;
}

function QuoteDraftFields({ step, form, update, books, clients }: any) { if (step === 0) return <div className="form-section"><h2>Client and contact</h2><div className="two-col"><label>Client name<input value={form.clientName} list="client-options" onChange={(e) => update('clientName', e.target.value)} required /></label><label>Book of business<select value={form.bookOfBusinessId} onChange={(e) => update('bookOfBusinessId', e.target.value)}>{books.map((book: BookOfBusiness) => <option key={book.id} value={book.id}>{book.name}</option>)}</select></label></div><label>Contact details<textarea value={form.contact} onChange={(e) => update('contact', e.target.value)} placeholder="Primary contact details or notes" /></label><datalist id="client-options">{clients.map((client: Client) => <option key={client.id} value={client.name} />)}</datalist></div>; if (step === 1) return <div className="form-section"><h2>Risk basics</h2><div className="two-col"><label>Risk profile<select value={form.riskProfile} onChange={(e) => update('riskProfile', e.target.value)}><option>Standard</option><option>Low</option><option>High</option></select></label><label>Annual turnover (ZAR)<input type="number" min="0" value={form.annualTurnover} onChange={(e) => update('annualTurnover', e.target.value)} /></label></div><label>Sum insured (ZAR)<input type="number" min="0" value={form.sumInsured} onChange={(e) => update('sumInsured', e.target.value)} /></label></div>; if (step === 2) return <div className="form-section"><h2>Product and cover requirements</h2><label>Product line<input required value={form.productLine} onChange={(e) => update('productLine', e.target.value)} placeholder="e.g. Commercial property" /></label><label>Cover requirements<textarea value={form.coverRequirements} onChange={(e) => update('coverRequirements', e.target.value)} /></label><div className="two-col"><label>Excess (ZAR)<input type="number" min="0" value={form.excess || ''} onChange={(e) => update('excess', e.target.value)} /></label><label>Quote validity date<input type="date" value={form.validUntil} onChange={(e) => update('validUntil', e.target.value)} /></label></div></div>; if (step === 3) return <div className="form-section"><h2>Supporting documents</h2><p className="muted">Choose documents in the Documents workspace after the quote record exists. A local filename is never presented as uploaded.</p><EmptyState icon={Upload} title="No supporting documents selected" body="You can upload and link documents after recording the local quote." /></div>; if (step === 4) return <ReviewFields form={form} type="quote" />; return <div className="record-summary"><CheckCircle2 size={30} /><h2>Ready to record</h2><p>The quote will be saved as Recorded in BrokerPro. No external delivery will be claimed while the submission port is unconfigured.</p></div>; }

function ClaimDraftFields({ step, form, update, books, clients }: any) { if (step === 0) return <div className="form-section"><h2>Client and policy reference</h2><div className="two-col"><label>Client name<input required value={form.clientName} list="claim-client-options" onChange={(e) => update('clientName', e.target.value)} /></label><label>Book of business<select value={form.bookOfBusinessId} onChange={(e) => update('bookOfBusinessId', e.target.value)}>{books.map((book: BookOfBusiness) => <option key={book.id} value={book.id}>{book.name}</option>)}</select></label></div><label>Policy reference<input value={form.policyRefProvided} onChange={(e) => update('policyRefProvided', e.target.value)} placeholder="Optional policy number" /></label><datalist id="claim-client-options">{clients.map((client: Client) => <option key={client.id} value={client.name} />)}</datalist></div>; if (step === 1) return <div className="form-section"><h2>Incident details</h2><div className="two-col"><label>Incident type<input required value={form.incidentType} onChange={(e) => update('incidentType', e.target.value)} /></label><label>Date of incident<input required type="date" value={form.dateOfIncident} onChange={(e) => update('dateOfIncident', e.target.value)} /></label></div><label>Incident summary<textarea required value={form.incidentSummary} onChange={(e) => update('incidentSummary', e.target.value)} /></label><label>Estimated value (ZAR)<input type="number" min="0" value={form.valueZAR || ''} onChange={(e) => update('valueZAR', e.target.value)} /></label></div>; if (step === 2) return <div className="form-section"><h2>Parties and contact details</h2><label>Parties involved<textarea value={form.parties} onChange={(e) => update('parties', e.target.value)} /></label><label>Contact details<textarea value={form.contact} onChange={(e) => update('contact', e.target.value)} /></label></div>; if (step === 3) return <div className="form-section"><h2>Evidence checklist</h2><p className="muted">Checklist items are persisted after the FNOL is recorded. Before then, they remain draft data.</p><label>Evidence items<textarea value={(form.checklist || []).map((item: any) => item.name).join('\n')} onChange={(e) => update('checklist', e.target.value.split('\n').filter(Boolean).map((name: string) => ({ name, status: 'missing' })))} placeholder="One evidence item per line" /></label></div>; if (step === 4) return <div className="form-section"><h2>Document upload</h2><p className="muted">Upload linked evidence from the Documents workspace after the FNOL record exists.</p><EmptyState icon={Upload} title="No evidence uploaded" body="A selected browser filename is not an uploaded document." /></div>; if (step === 5) return <ReviewFields form={form} type="claim" />; return <div className="record-summary"><CheckCircle2 size={30} /><h2>Ready to record</h2><p>The FNOL will be saved as Recorded in BrokerPro. External claim delivery remains unavailable until the neutral submission port is configured.</p></div>; }

function ReviewFields({ form, type }: any) { return <div className="form-section"><h2>Review before recording</h2><dl className="definition-grid"><div><dt>Client</dt><dd>{form.clientName || 'Not set'}</dd></div><div><dt>{type === 'quote' ? 'Product line' : 'Incident type'}</dt><dd>{form.productLine || form.incidentType || 'Not set'}</dd></div><div><dt>Book of business</dt><dd>{form.bookOfBusinessId || 'Not set'}</dd></div><div><dt>External delivery</dt><dd>Integration Not Configured</dd></div></dl></div>; }

  function QuoteDetailScreen({ workspace, quoteId, back, navigate, refresh }: any) { const quote = workspace.quotes.find((item: Quote) => item.id === quoteId); const [copyState, setCopyState] = useState('Copy reference'); const [receiptState, setReceiptState] = useState('Copy receipt'); if (!quote) return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to quotes</Button><EmptyState icon={FileText} title="Quote not found" body="The selected quote is not available in the current quote state." /></div>; const docs = workspace.documents.filter((item: DocumentItem) => item.linkedRef === quote.id); const actions = workspace.actions.filter((item: ActionRequiredItem) => item.recordId === quote.id); const activity = workspace.activities.filter((item: ActivityEvent) => item.linkedRef === quote.id); const copy = async () => { await navigator.clipboard?.writeText(quote.id); setCopyState('Copied'); window.setTimeout(() => setCopyState('Copy reference'), 1500); }; const copyReceipt = async () => { await navigator.clipboard?.writeText(quote.submissionLedgerRef?.receiptWording || ''); setReceiptState('Copied'); window.setTimeout(() => setReceiptState('Copy receipt'), 1500); }; return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to quotes</Button><section className="record-hero"><div><p className="eyebrow">Quote detail · {quote.id}</p><h1>{quote.clientName || 'Client not set'}</h1><p>{quote.productLine || 'Product not set'} · {quote.id}</p></div><StatusBadge value={quote.status} /></section><div className="hero-actions"><Button variant="secondary" onClick={copy}><Copy size={15} /> {copyState}</Button>{quote.submissionLedgerRef && <Button variant="secondary" onClick={copyReceipt}><Copy size={15} /> {receiptState}</Button>}<Button onClick={() => navigate('communications')}><MessageSquare size={15} /> Prepare update request</Button></div><div className="detail-grid"><section className="panel"><p className="eyebrow">Risk summary</p><dl className="definition-grid"><div><dt>Risk profile</dt><dd>{quote.riskProfile}</dd></div><div><dt>Annual turnover</dt><dd>{quote.annualTurnover ? `R ${quote.annualTurnover.toLocaleString()}` : 'Not recorded'}</dd></div><div><dt>Sum insured</dt><dd>{quote.sumInsured ? `R ${quote.sumInsured.toLocaleString()}` : 'Not recorded'}</dd></div><div><dt>Requirements</dt><dd>{quote.underwritingNotes?.length || 0} recorded</dd></div></dl></section><section className="panel"><p className="eyebrow">Submission ledger</p>{quote.submissionLedgerRef ? <div className="receipt"><strong>{quote.submissionLedgerRef.submissionId}</strong><p>{quote.submissionLedgerRef.receiptWording}</p><StatusBadge value={quote.submissionLedgerRef.deliveryState} /></div> : <EmptyState icon={CircleDashed} title="No receipt yet" body="This quote remains a local draft." />}</section></div><div className="detail-grid"><section className="panel"><div className="panel-heading"><h2>Requirements & documents</h2></div>{docs.length ? <RelatedRecords items={docs} empty="" /> : <EmptyState icon={FolderOpen} title="No linked documents" body="Upload a document and link it to this quote from Documents." />}{actions.length > 0 && <div className="subsection"><p className="eyebrow">Actions required</p>{actions.map((action: ActionRequiredItem) => <p key={action.id}>{action.nextActionText} · {action.bottleneck}</p>)}</div>}</section><section className="panel"><div className="panel-heading"><h2>Activity timeline</h2></div>{activity.length ? <ActivityTimeline events={activity} /> : <EmptyState icon={Activity} title="No activity recorded" body="Activity appears after real BrokerPro changes." />}</section></div></div>; }

function ClaimsScreen({ workspace, navigate, openClaim }: any) { const [query, setQuery] = useState(''); const [status, setStatus] = useState('all'); const filtered = workspace.claims.filter((item: Claim) => `${item.id} ${item.clientName} ${item.incidentType}`.toLowerCase().includes(query.toLowerCase()) && (status === 'all' || item.status === status)); return <div className="content-stack"><PageHeader eyebrow="FNOL register" title="Claims" description="Claim records are recorded locally with an honest integration state." actions={<Button onClick={() => navigate('fnol-claim')}><Plus size={16} /> Record FNOL</Button>} /><div className="filter-bar"><div className="field-with-icon"><Search size={16} /><input aria-label="Search claims" placeholder="Search claim reference, client or incident" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select aria-label="Claim status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All statuses</option>{claimStatuses.map((item) => <option key={item}>{item}</option>)}</select></div><section className="panel table-panel">{filtered.length === 0 ? <EmptyState icon={BriefcaseBusiness} title="No claim records yet" body="Record an FNOL when a client reports an incident." action={<Button onClick={() => navigate('fnol-claim')}><Plus size={16} /> Record FNOL</Button>} /> : <div className="responsive-table"><table><thead><tr><th>Claim</th><th>Client</th><th>Incident</th><th>Status</th><th>Incident date</th><th>Evidence</th></tr></thead><tbody>{filtered.map((item: Claim) => <tr className="clickable-row" key={item.id} onClick={() => openClaim(item.id)}><td><strong>{item.id}</strong><small>{item.submissionLedgerRef?.submissionId || 'No receipt yet'}</small></td><td>{item.clientName || 'Client not set'}</td><td>{item.incidentType || 'Incident type not set'}</td><td><StatusBadge value={item.status} /></td><td>{formatDateOnly(item.dateOfIncident)}</td><td>{item.checklist?.filter((check) => check.status === 'missing').length || 0} outstanding</td></tr>)}</tbody></table></div>}</section></div>; }

function ClaimDetailScreen({ workspace, claimId, back, refresh }: any) { const claim = workspace.claims.find((item: Claim) => item.id === claimId); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [saving, setSaving] = useState(''); if (!claim) return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to claims</Button><EmptyState icon={BriefcaseBusiness} title="Claim not found" body="The selected claim is not available in the current claim state." /></div>; const docs = workspace.documents.filter((item: DocumentItem) => item.linkedRef === claim.id); const actions = workspace.actions.filter((item: ActionRequiredItem) => item.recordId === claim.id); const activity = workspace.activities.filter((item: ActivityEvent) => item.linkedRef === claim.id); const updateChecklist = async (item: any) => { setSaving(item.name); setError(''); try { await api.updateClaimChecklist(claim.id, item.name, item.status === 'uploaded' ? 'missing' : 'uploaded'); await refresh(); } catch (err: any) { setError(err.message || 'Checklist update failed.'); } finally { setSaving(''); } }; const prepareEvidence = async () => { setNotice(''); setError(''); try { await api.createCommunication({ linkedRef: claim.id, clientName: claim.clientName, channel: 'Email draft', recipientDisplay: '', subject: `Evidence request for ${claim.id}`, body: 'Please provide the outstanding evidence listed in BrokerPro.', bookOfBusinessId: claim.bookOfBusinessId }); setNotice('Evidence request prepared in BrokerPro. Delivery integration is not configured.'); } catch (err: any) { setError(err.message); } }; return <div className="content-stack"><Button variant="quiet" onClick={back}><ArrowLeft size={16} /> Back to claims</Button><section className="record-hero"><div><p className="eyebrow">Claim detail · {claim.id}</p><h1>{claim.clientName || 'Client not set'}</h1><p>{claim.incidentType || 'Incident not set'} · {claim.policyRefProvided || 'No policy reference'}</p></div><StatusBadge value={claim.status} /></section>{error && <InlineError message={error} />}{notice && <InlineNotice message={notice} />}<div className="hero-actions"><Button variant="secondary" onClick={prepareEvidence}><MessageSquare size={15} /> Prepare evidence request</Button>{claim.submissionLedgerRef && <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(claim.submissionLedgerRef?.receiptWording || '')}><Download size={15} /> Copy receipt</Button>}</div><div className="detail-grid"><section className="panel"><p className="eyebrow">Incident summary</p><p className="large-copy">{claim.incidentSummary || 'No incident summary recorded.'}</p><dl className="definition-grid"><div><dt>Date of incident</dt><dd>{formatDateOnly(claim.dateOfIncident)}</dd></div><div><dt>Estimated value</dt><dd>{claim.valueZAR ? `R ${claim.valueZAR.toLocaleString()}` : 'Not recorded'}</dd></div></dl></section><section className="panel"><p className="eyebrow">FNOL ledger receipt</p>{claim.submissionLedgerRef ? <div className="receipt"><strong>{claim.submissionLedgerRef.submissionId}</strong><p>{claim.submissionLedgerRef.receiptWording}</p><StatusBadge value={claim.submissionLedgerRef.deliveryState} /></div> : <EmptyState icon={CircleDashed} title="No receipt yet" body="This FNOL remains a local draft." />}</section></div><div className="detail-grid"><section className="panel"><div className="panel-heading"><h2>Evidence checklist</h2></div>{claim.checklist?.length ? <div className="checklist">{claim.checklist.map((item: any) => <button key={item.name} disabled={saving === item.name} onClick={() => updateChecklist(item)}><span className={`check-icon ${item.status === 'uploaded' ? 'done' : ''}`}>{item.status === 'uploaded' ? <Check size={14} /> : <CircleDashed size={14} />}</span><span><strong>{item.name}</strong><small>{item.status === 'uploaded' ? `Recorded ${item.uploadedDate || ''}` : 'Outstanding evidence'}</small></span></button>)}</div> : <EmptyState icon={ListChecks} title="No evidence checklist items" body="Evidence items will appear when returned with the FNOL record." />}{docs.length === 0 && <p className="muted subsection">No linked documents.</p>}{actions.length > 0 && <div className="subsection"><p className="eyebrow">Actions required</p>{actions.map((action: ActionRequiredItem) => <p key={action.id}>{action.nextActionText}</p>)}</div>}</section><section className="panel"><div className="panel-heading"><h2>Activity timeline</h2></div>{activity.length ? <ActivityTimeline events={activity} /> : <EmptyState icon={Activity} title="No activity recorded" body="Activity appears after real BrokerPro changes." />}</section></div></div>; }

function DocumentsScreen({ workspace, user, refresh }: any) { const [query, setQuery] = useState(''); const [visibility, setVisibility] = useState('all'); const [showUpload, setShowUpload] = useState(false); const [downloadError, setDownloadError] = useState(''); const visible = workspace.documents.filter((item: DocumentItem) => `${item.name} ${item.linkedRef}`.toLowerCase().includes(query.toLowerCase()) && (visibility === 'all' || item.visibilityStatus === visibility)); const download = async (item: DocumentItem) => { setDownloadError(''); try { const signed = await api.generateSignedUrl(item.id); window.open(signed.signedUrl, '_blank', 'noopener,noreferrer'); } catch (err: any) { setDownloadError(err.message || 'The download link could not be created or has expired.'); } }; return <div className="content-stack"><PageHeader eyebrow="Repository" title="Documents" description="Uploaded documents are shown only after the server confirms document creation." actions={<Button onClick={() => setShowUpload(true)}><Upload size={16} /> Upload document</Button>} />{downloadError && <InlineError message={downloadError} />}<div className="filter-bar"><div className="field-with-icon"><Search size={16} /><input aria-label="Search documents" placeholder="Search filename or linked reference" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select aria-label="Document visibility" value={visibility} onChange={(e) => setVisibility(e.target.value)}><option value="all">All visibility</option><option>Broker Visible</option><option>Client Ready</option><option>Private Tenant Document</option><option>Needs Review</option></select></div><section className="panel table-panel">{visible.length === 0 ? <EmptyState icon={FolderOpen} title="No documents yet" body="Upload a document and link it to a client, quote, claim or policy." action={<Button onClick={() => setShowUpload(true)}><Upload size={16} /> Upload document</Button>} /> : <div className="responsive-table"><table><thead><tr><th>Document</th><th>Type / size</th><th>Linked record</th><th>Visibility</th><th>Updated</th><th>Source</th></tr></thead><tbody>{visible.map((item: DocumentItem) => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.id} · {item.version || 'v1'}</small></td><td>{item.fileType}<small>{item.fileSize}</small></td><td>{item.linkedRef}<small>{item.linkedType}</small></td><td><StatusBadge value={item.visibilityStatus} /></td><td>{formatDateOnly(item.dateUpdated)}</td><td><Button variant="quiet" onClick={() => download(item)}><Download size={15} /> Download</Button></td></tr>)}</tbody></table></div>}</section>{showUpload && <UploadModal workspace={workspace} user={user} onClose={() => setShowUpload(false)} onSaved={async () => { setShowUpload(false); await refresh(); }} />}</div>; }

function UploadModal({ workspace, onClose, onSaved }: any) { const [file, setFile] = useState<File | null>(null); const [linkedRef, setLinkedRef] = useState(''); const [linkedType, setLinkedType] = useState<any>('client'); const [visibility, setVisibility] = useState<any>('Private Tenant Document'); const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const records = [...workspace.clients.map((item: Client) => ({ id: item.id, label: item.name, type: 'client', book: item.bookOfBusinessId })), ...workspace.quotes.map((item: Quote) => ({ id: item.id, label: item.clientName, type: 'quote', book: item.bookOfBusinessId })), ...workspace.claims.map((item: Claim) => ({ id: item.id, label: item.clientName, type: 'claim', book: item.bookOfBusinessId })), ...workspace.policies.map((item: PolicyRecord) => ({ id: item.id, label: item.policyNumber, type: 'policy', book: item.bookOfBusinessId }))]; const submit = async (event: React.FormEvent) => { event.preventDefault(); if (!file || !linkedRef) { setError('Choose a confirmed file and linked record.'); return; } setSaving(true); setError(''); try { const buffer = await file.arrayBuffer(); const bytes = new Uint8Array(buffer); let binary = ''; bytes.forEach((byte) => { binary += String.fromCharCode(byte); }); await api.uploadDocument({ name: file.name, linkedRef, linkedType, visibilityStatus: visibility, bookOfBusinessId: records.find((item) => item.id === linkedRef)?.book, fileSize: `${Math.max(1, Math.round(file.size / 1024))} KB` }, btoa(binary)); await onSaved(); } catch (err: any) { setError(err.message || 'Upload failed. The document was not added.'); } finally { setSaving(false); } }; return <Modal title="Upload document" onClose={onClose}><form className="stack-form" onSubmit={submit}><label>File<input type="file" required onChange={(e) => setFile(e.target.files?.[0] || null)} /><small>{file ? `Selected — not uploaded: ${file.name}` : 'No file selected'}</small></label><label>Linked record<select required value={linkedRef} onChange={(e) => { setLinkedRef(e.target.value); setLinkedType(records.find((item) => item.id === e.target.value)?.type || 'client'); }}><option value="">Select a record</option>{records.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.label}</option>)}</select></label><label>Visibility<select value={visibility} onChange={(e) => setVisibility(e.target.value)}><option>Private Tenant Document</option><option>Broker Visible</option><option>Client Ready</option><option>Needs Review</option></select></label>{error && <InlineError message={error} />}<div className="modal-actions"><Button variant="secondary" type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Uploading…' : 'Confirm upload'}</Button></div></form></Modal>; }

function CommunicationsScreen({ workspace, refresh }: any) { const [tab, setTab] = useState<'drafts' | 'notifications'>('drafts'); const [showNew, setShowNew] = useState(false); return <div className="content-stack"><PageHeader eyebrow="Operational messaging" title="Communications & Notifications" description="Prepare local communication records without claiming delivery." actions={tab === 'drafts' ? <Button onClick={() => setShowNew(true)}><Plus size={16} /> New communication draft</Button> : undefined} /><div className="tab-bar"><button className={tab === 'drafts' ? 'active' : ''} onClick={() => setTab('drafts')}>Communication drafts</button><button className={tab === 'notifications' ? 'active' : ''} onClick={() => setTab('notifications')}>Notifications</button></div>{tab === 'drafts' ? <section className="panel">{workspace.communications.length === 0 ? <EmptyState icon={MessageSquare} title="No communication drafts" body="Create a phone note, BrokerPro note or email draft from a real linked record." action={<Button onClick={() => setShowNew(true)}><Plus size={16} /> New draft</Button>} /> : <div className="communication-list">{workspace.communications.map((item: CommunicationDraft) => <div className="communication-card" key={item.id}><div><div className="row-between"><strong>{item.subject || item.linkedRef}</strong><StatusBadge value={item.status} /></div><small>{item.channel} · {item.clientName || 'Client not set'} · {formatDate(item.updatedAt)}</small><p>{item.body}</p></div><div className="row-actions"><Button variant="secondary" onClick={() => navigator.clipboard?.writeText(item.body)}><Copy size={15} /> Copy</Button><Button variant="quiet" onClick={() => { const blob = new Blob([item.body], { type: 'text/plain' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${item.id}.txt`; link.click(); URL.revokeObjectURL(link.href); }}><Download size={15} /> Download</Button></div></div>)}</div>}</section> : <section className="panel">{workspace.notifications.length === 0 ? <EmptyState icon={Bell} title="No notifications" body="In-app notifications appear only after real BrokerPro events." /> : <div className="notification-list static">{workspace.notifications.map((item: NotificationItem) => <div className={`notification-row ${item.unread ? 'unread' : ''}`} key={item.id}><span className="notification-icon"><Bell size={15} /></span><span><strong>{item.title}</strong><small>{item.description}</small><time>{formatDate(item.time)}</time></span></div>)}</div>}</section>}{showNew && <CommunicationModal workspace={workspace} onClose={() => setShowNew(false)} onSaved={async () => { setShowNew(false); await refresh(); }} />}</div>; }

function CommunicationModal({ workspace, onClose, onSaved }: any) { const records = [...workspace.quotes.map((item: Quote) => ({ id: item.id, clientName: item.clientName, book: item.bookOfBusinessId })), ...workspace.claims.map((item: Claim) => ({ id: item.id, clientName: item.clientName, book: item.bookOfBusinessId })), ...workspace.clients.map((item: Client) => ({ id: item.id, clientName: item.name, book: item.bookOfBusinessId }))]; const [form, setForm] = useState<any>({ linkedRef: '', channel: 'Email draft', recipientDisplay: '', subject: '', body: '' }); const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const submit = async (event: React.FormEvent) => { event.preventDefault(); const record = records.find((item) => item.id === form.linkedRef); setSaving(true); try { await api.createCommunication({ ...form, clientName: record?.clientName, bookOfBusinessId: record?.book }); await onSaved(); } catch (err: any) { setError(err.message); } finally { setSaving(false); } }; return <Modal title="New communication draft" onClose={onClose}><form className="stack-form" onSubmit={submit}><label>Linked record<select required value={form.linkedRef} onChange={(e) => setForm({ ...form, linkedRef: e.target.value })}><option value="">Select a record</option>{records.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.clientName}</option>)}</select></label><label>Channel<select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}><option>Email draft</option><option>Phone note</option><option>BrokerPro note</option></select></label><label>Recipient display<input value={form.recipientDisplay} onChange={(e) => setForm({ ...form, recipientDisplay: e.target.value })} /></label><label>Subject<input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label><label>Body<textarea required value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></label><p className="callout"><Info size={16} /> Delivery integration is not configured. This record can be copied or downloaded; it cannot be sent from BrokerPro.</p>{error && <InlineError message={error} />}<div className="modal-actions"><Button variant="secondary" type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</Button></div></form></Modal>; }

function ExchangeScreen({ workspace, user, refresh }: any) {
  const [tab, setTab] = useState<'outbox' | 'email' | 'status'>('outbox');
  const [stateFilter, setStateFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const isAdmin = user.role.includes('Administrator') || user.role.includes('Operations Manager');
  const overview: ExchangeOverview = workspace.exchange;
  const outbox = overview.outbox.filter((event: ExchangeOutboxEvent) => (stateFilter === 'all' || event.state === stateFilter) && (typeFilter === 'all' || event.recordType === typeFilter));
  const reconcile = async () => {
    setBusy('reconcile'); setMessage(''); setError('');
    try { const result = await api.runExchangeReconciliation(); setMessage(`Reconciliation checked ${result.checked} event(s) and flagged ${result.flagged}.`); await refresh(); }
    catch (err: any) { setError(err.message || 'Reconciliation could not be completed.'); }
    finally { setBusy(''); }
  };
  const requeue = async (event: ExchangeOutboxEvent) => {
    setBusy(event.id); setMessage(''); setError('');
    try { await api.requeueExchangeEvent(event.id); setMessage(`${event.submissionId} was requeued. Delivery is not confirmed until acknowledgement.`); await refresh(); }
    catch (err: any) { setError(err.message || 'The event could not be requeued.'); }
    finally { setBusy(''); }
  };
  return <div className="content-stack"><PageHeader eyebrow="Phase 4 exchange" title="Submission Exchange & Reconciliation" description="Trace every quote and FNOL from local receipt through neutral handoff, acknowledgement and broker-safe status updates." actions={isAdmin ? <Button onClick={reconcile} disabled={busy === 'reconcile'}><RefreshCw size={16} /> {busy === 'reconcile' ? 'Reconciling…' : 'Run reconciliation'}</Button> : undefined} />
    <div className="stat-grid exchange-stats"><StatCard label="Total submissions" value={overview.summary.total} hint="Durable outbox events" icon={LayoutList} /><StatCard label="Attention required" value={overview.summary.attentionRequired} hint="Blocked, unacknowledged or unmatched" icon={AlertCircle} /><StatCard label="Awaiting acknowledgement" value={overview.summary.awaitingAcknowledgement} hint="Claimed by a neutral connector" icon={Clock3} /><StatCard label="Acknowledged" value={overview.summary.acknowledged} hint="Processing receipt recorded" icon={CheckCircle2} /><StatCard label="Unmatched email" value={overview.summary.unmatchedEmail} hint="Requires reconciliation" icon={Mail} /></div>
    {message && <InlineNotice message={message} />}{error && <InlineError message={error} />}
    <p className="callout"><Info size={16} /> A queued or claimed event is not delivered. Only a recorded connector acknowledgement changes the delivery state to Acknowledged.</p>
    <div className="tab-bar"><button className={tab === 'outbox' ? 'active' : ''} onClick={() => setTab('outbox')}>Submission outbox</button><button className={tab === 'email' ? 'active' : ''} onClick={() => setTab('email')}>Email intake</button><button className={tab === 'status' ? 'active' : ''} onClick={() => setTab('status')}>Status events</button></div>
    {tab === 'outbox' && <><div className="filter-bar"><select aria-label="Exchange record type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">All record types</option><option value="quote">Quotes</option><option value="claim">Claims</option></select><select aria-label="Exchange state" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}><option value="all">All exchange states</option>{['Blocked', 'Queued', 'Awaiting Acknowledgement', 'Acknowledged', 'Failed', 'Reconciliation Required'].map((state) => <option key={state}>{state}</option>)}</select><span className="filter-result">{outbox.length} visible</span></div><section className="panel table-panel">{outbox.length === 0 ? <EmptyState icon={RefreshCw} title="No exchange events in this view" body="A durable event is created only when a real quote or FNOL is recorded." /> : <div className="responsive-table"><table><thead><tr><th>Submission</th><th>Record</th><th>Exchange state</th><th>Attempts</th><th>Last movement</th><th>Action</th></tr></thead><tbody>{outbox.map((event: ExchangeOutboxEvent) => <tr key={event.id}><td><strong>{event.submissionId}</strong><small>{event.id} · {event.correlationId}</small></td><td>{event.recordId}<small>{event.recordType} · {event.bookOfBusinessId}</small></td><td><StatusBadge value={event.state} />{event.lastError && <small>{event.lastError}</small>}</td><td>{event.attemptCount}</td><td>{formatDate(event.updatedAt)}</td><td>{isAdmin && event.state !== 'Acknowledged' ? <button className="micro-button" disabled={busy === event.id} onClick={() => requeue(event)}>{busy === event.id ? 'Requeueing…' : 'Requeue'}</button> : <span className="muted">No action</span>}</td></tr>)}</tbody></table></div>}</section></>}
    {tab === 'email' && <section className="panel table-panel">{overview.emailIntake.length === 0 ? <EmptyState icon={Mail} title="No email intake metadata" body="Only authenticated neutral email-intake metadata appears here; message bodies are not accepted." /> : <div className="responsive-table"><table><thead><tr><th>Message</th><th>Subject metadata</th><th>Match</th><th>Correlation</th><th>Received</th></tr></thead><tbody>{overview.emailIntake.map((event: EmailIntakeRecord) => <tr key={event.id}><td><strong>{event.messageId}</strong><small>{event.senderDisplay || 'Sender not supplied'}</small></td><td>{event.subject}</td><td><StatusBadge value={event.state} /><small>{event.linkedRecordId || 'Reconciliation required'}</small></td><td>{event.correlationId}</td><td>{formatDate(event.receivedAt)}</td></tr>)}</tbody></table></div>}</section>}
    {tab === 'status' && <section className="panel table-panel">{overview.statusEvents.length === 0 ? <EmptyState icon={Activity} title="No inbound status events" body="Broker-safe status updates appear after an acknowledged submission receives a sequenced connector event." /> : <div className="responsive-table"><table><thead><tr><th>Record</th><th>Status</th><th>Sequence</th><th>Disposition</th><th>Received</th></tr></thead><tbody>{overview.statusEvents.map((event) => <tr key={event.id}><td><strong>{event.recordId}</strong><small>{event.correlationId}</small></td><td>{event.status}</td><td>{event.sequence}</td><td><StatusBadge value={event.disposition} /></td><td>{formatDate(event.receivedAt)}</td></tr>)}</tbody></table></div>}</section>}
  </div>;
}

function BrokerageAdminScreen({ workspace, refresh }: any) {
  const [tab, setTab] = useState("Branding");
  const [branding, setBranding] = useState(workspace.branding);
  const [message, setMessage] = useState("");
  const [inviteForm, setInviteForm] = useState({
    name: "",
    email: "",
    role: "Senior Commercial Broker",
    assignedBooks: [] as string[],
  });
  const [inviteResult, setInviteResult] = useState<any>();
  const [newBookName, setNewBookName] = useState("");
  const [bookAssignments, setBookAssignments] = useState<
    Record<string, string>
  >({});
  const [portEdits, setPortEdits] = useState<Record<string, any>>({});
  const [exceptionForm, setExceptionForm] = useState({
    portId: workspace.ports[0]?.id || "",
    summary: "",
  });
  const [exceptionMessage, setExceptionMessage] = useState("");
  useEffect(() => {
    setBranding(workspace.branding);
    setPortEdits(
      Object.fromEntries(
        workspace.ports.map((port: NeutralIntegrationPort) => [
          port.id,
          {
            owner: port.owner || "",
            environment: port.environment || "Not selected",
            metadataState: port.metadataState || "Unconfigured",
            supportContact: port.supportContact || "",
          },
        ]),
      ),
    );
    if (!exceptionForm.portId && workspace.ports[0])
      setExceptionForm((current) => ({
        ...current,
        portId: workspace.ports[0].id,
      }));
  }, [workspace.branding, workspace.ports]);
  const saveBranding = async () => {
    try {
      const result = await api.updateBranding(branding);
      setBranding(result.branding);
      setMessage("Branding saved on the server.");
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Branding save failed.");
    }
  };
  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage("");
    try {
      const result = await api.inviteStaff(inviteForm);
      setInviteResult(result);
      setInviteForm({
        name: "",
        email: "",
        role: "Senior Commercial Broker",
        assignedBooks: [],
      });
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Invitation was rejected by the server.");
    }
  };
  const updateStatus = async (
    member: StaffMember,
    status: StaffMember["status"],
  ) => {
    try {
      await api.updateStaffStatus(member.id, status);
      setMessage(`Status for ${member.name} confirmed by the server.`);
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Staff status update failed.");
    }
  };
  const createBook = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newBookName.trim()) return;
    try {
      await api.createBook(newBookName.trim());
      setNewBookName("");
      setMessage("Book of business created on the server.");
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Book creation failed.");
    }
  };
  const assignBook = async (book: BookOfBusiness) => {
    const staffId = bookAssignments[book.id];
    if (!staffId) return;
    try {
      await api.assignBook(book.id, staffId);
      setMessage("Book assignment confirmed by the server.");
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Book assignment failed.");
    }
  };
  const savePort = async (port: NeutralIntegrationPort) => {
    try {
      await api.updatePortMetadata(port.id, portEdits[port.id]);
      setMessage(
        "Connector metadata saved. Port remains Integration Not Configured.",
      );
      await refresh();
    } catch (err: any) {
      setMessage(err.message || "Connector metadata update failed.");
    }
  };
  const setPortConnection = async (
    port: NeutralIntegrationPort,
    enabled: boolean,
  ) => {
    try {
      await api.updatePortConnection(port.id, enabled);
      setMessage(
        `${port.name} ${enabled ? "enabled" : "disabled"}. Acknowledgement is still required before any submission is shown as delivered.`,
      );
      await refresh();
    } catch (err: any) {
      setMessage(
        err.message || "Connector connection state could not be changed.",
      );
    }
  };
  const queueException = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await api.createIntegrationException(exceptionForm);
      setExceptionForm((current) => ({ ...current, summary: "" }));
      setExceptionMessage(
        "Exception queued on the server. No external message was delivered.",
      );
      await refresh();
    } catch (err: any) {
      setExceptionMessage(err.message || "Exception could not be queued.");
    }
  };
  return (
    <div className="content-stack">
      <PageHeader
        eyebrow="Administration"
        title="Brokerage Administration"
        description="Server-confirmed membership, books and neutral connector metadata for this brokerage workspace."
      />
      <div className="tab-bar">
        {[
          "Branding",
          "Staff",
          "Books of business",
          "SLA preferences",
          "Integrations",
        ].map((item) => (
          <button
            className={tab === item ? "active" : ""}
            key={item}
            onClick={() => setTab(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {message && <InlineNotice message={message} />}
      {tab === "Branding" && (
        <section className="panel admin-grid">
          <div className="stack-form">
            <label>
              Brokerage name
              <input
                value={branding.brokerageName}
                onChange={(e) =>
                  setBranding({ ...branding, brokerageName: e.target.value })
                }
              />
            </label>
            <label>
              Logo URL
              <input
                value={branding.logoUrl}
                onChange={(e) =>
                  setBranding({ ...branding, logoUrl: e.target.value })
                }
              />
            </label>
            <div className="two-col">
              <label>
                Primary colour
                <input
                  type="color"
                  value={branding.primaryColor}
                  onChange={(e) =>
                    setBranding({ ...branding, primaryColor: e.target.value })
                  }
                />
              </label>
              <label>
                Accent colour
                <input
                  type="color"
                  value={branding.accentColor}
                  onChange={(e) =>
                    setBranding({ ...branding, accentColor: e.target.value })
                  }
                />
              </label>
            </div>
            <label>
              Co-branding text
              <input
                value={branding.coBrandingText}
                onChange={(e) =>
                  setBranding({ ...branding, coBrandingText: e.target.value })
                }
              />
            </label>
            <Button onClick={saveBranding}>
              <Check size={16} /> Save branding
            </Button>
          </div>
          <div
            className="branding-preview"
            style={
              {
                "--preview-primary": branding.primaryColor,
                "--preview-accent": branding.accentColor,
              } as React.CSSProperties
            }
          >
            <p className="eyebrow">Live preview</p>
            <div className="preview-brand">
              <span className="brand-mark small">BP</span>
              <strong>{branding.brokerageName || "Brokerage workspace"}</strong>
            </div>
            <div className="preview-card">
              <span style={{ background: branding.accentColor }} />
              <div>
                <strong>BrokerPro workspace</strong>
                <small>{branding.coBrandingText}</small>
              </div>
            </div>
          </div>
        </section>
      )}
      {tab === "Staff" && (
        <div className="admin-stack">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Membership</p>
                <h2>Staff status</h2>
              </div>
              <UserPlus size={20} />
            </div>
            <div className="responsive-table">
              <table>
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Status</th>
                    <th>Role</th>
                    <th>Assigned books</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.staff.map((member: StaffMember) => (
                    <tr key={member.id}>
                      <td>
                        <strong>{member.name}</strong>
                        <small>{member.email}</small>
                      </td>
                      <td>
                        <select
                          aria-label={`Status for ${member.name}`}
                          value={member.status}
                          onChange={(event) =>
                            updateStatus(
                              member,
                              event.target.value as StaffMember["status"],
                            )
                          }
                        >
                          <option>Active</option>
                          <option>Invited</option>
                          <option>Suspended</option>
                        </select>
                      </td>
                      <td>{member.role}</td>
                      <td>
                        {member.assignedBooks.join(", ") || "None assigned"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Invitation</p>
                <h2>Invite staff member</h2>
              </div>
              <Mail size={20} />
            </div>
            <form className="stack-form" onSubmit={invite}>
              <div className="two-col">
                <label>
                  Name
                  <input
                    required
                    value={inviteForm.name}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  Email
                  <input
                    required
                    type="email"
                    value={inviteForm.email}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, email: e.target.value })
                    }
                  />
                </label>
              </div>
              <label>
                Role
                <select
                  value={inviteForm.role}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, role: e.target.value })
                  }
                >
                  <option>Senior Commercial Broker</option>
                  <option>Claims Liaison</option>
                  <option>Brokerage Administrator (HRS)</option>
                  <option>Auditor / Read-Only</option>
                </select>
              </label>
              <label>
                Initial books
                <select
                  multiple
                  value={inviteForm.assignedBooks}
                  onChange={(e) =>
                    setInviteForm({
                      ...inviteForm,
                      assignedBooks: Array.from(e.target.selectedOptions).map(
                        (option: HTMLOptionElement) => option.value,
                      ),
                    })
                  }
                >
                  {workspace.books.map((book: BookOfBusiness) => (
                    <option key={book.id} value={book.id}>
                      {book.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit">Create invitation</Button>
            </form>
            {inviteResult && (
              <div className="token-reveal">
                <InlineNotice message="Invitation created. Copy the token now; it is not returned again." />
                <label>
                  Invitation token
                  <input
                    readOnly
                    value={inviteResult.inviteToken}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </label>
                <Button
                  variant="secondary"
                  onClick={() =>
                    navigator.clipboard?.writeText(inviteResult.inviteToken)
                  }
                >
                  Copy token
                </Button>
              </div>
            )}
          </section>
        </div>
      )}
      {tab === "Books of business" && (
        <div className="admin-stack">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Portfolio structure</p>
                <h2>Books of business</h2>
              </div>
              <BriefcaseBusiness size={20} />
            </div>
            <form className="inline-form" onSubmit={createBook}>
              <input
                aria-label="New book name"
                placeholder="New book name"
                value={newBookName}
                onChange={(e) => setNewBookName(e.target.value)}
              />
              <Button type="submit">
                <Plus size={16} /> Create book
              </Button>
            </form>
            <div className="responsive-table">
              <table>
                <thead>
                  <tr>
                    <th>Book</th>
                    <th>Assigned staff</th>
                    <th>Records</th>
                    <th>Confirm assignment</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.books.map((book: BookOfBusiness) => (
                    <tr key={book.id}>
                      <td>
                        <strong>{book.name}</strong>
                        <small>{book.id}</small>
                      </td>
                      <td>
                        {workspace.staff
                          .filter((member: StaffMember) =>
                            member.assignedBooks.includes(book.id),
                          )
                          .map((member: StaffMember) => member.name)
                          .join(", ") || "Unassigned"}
                      </td>
                      <td>
                        {
                          workspace.clients.filter(
                            (item: Client) => item.bookOfBusinessId === book.id,
                          ).length
                        }{" "}
                        clients ·{" "}
                        {
                          workspace.quotes.filter(
                            (item: Quote) => item.bookOfBusinessId === book.id,
                          ).length
                        }{" "}
                        quotes ·{" "}
                        {
                          workspace.claims.filter(
                            (item: Claim) => item.bookOfBusinessId === book.id,
                          ).length
                        }{" "}
                        claims
                      </td>
                      <td>
                        <select
                          aria-label={`Assign ${book.name}`}
                          value={bookAssignments[book.id] || ""}
                          onChange={(e) =>
                            setBookAssignments({
                              ...bookAssignments,
                              [book.id]: e.target.value,
                            })
                          }
                        >
                          <option value="">Select staff</option>
                          {workspace.staff
                            .filter(
                              (member: StaffMember) =>
                                member.status !== "Suspended",
                            )
                            .map((member: StaffMember) => (
                              <option key={member.id} value={member.id}>
                                {member.name}
                              </option>
                            ))}
                        </select>
                        <button
                          className="micro-button"
                          disabled={!bookAssignments[book.id]}
                          onClick={() => assignBook(book)}
                        >
                          Confirm
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {tab === "SLA preferences" && (
        <SlaPanel preferences={workspace.sla} refresh={refresh} />
      )}
      {tab === "Integrations" && (
        <div className="admin-stack">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Neutral ports</p>
                <h2>Connector metadata</h2>
              </div>
              <StatusBadge value={workspace.ports.some((port: NeutralIntegrationPort) => port.connectionState === "Enabled") ? "Configured" : "Integration Not Configured"} />
            </div>
            <p className="callout">
              <Info size={16} /> Phase 4 endpoints remain disabled until
              metadata is complete, a server-side connector credential exists
              and an administrator explicitly enables a supported port. No
              payment operation is available.
            </p>
            <div className="integration-metadata-list">
              {workspace.ports.map((port: NeutralIntegrationPort) => (
                <div className="integration-metadata-row" key={port.id}>
                  <div>
                    <strong>{port.name}</strong>
                    <small>{port.responsibility}</small>
                    <StatusBadge value={port.status} />
                  </div>
                  <div className="integration-metadata-form">
                    <input
                      aria-label={`Owner for ${port.name}`}
                      placeholder="Owner"
                      value={portEdits[port.id]?.owner || ""}
                      onChange={(e) =>
                        setPortEdits({
                          ...portEdits,
                          [port.id]: {
                            ...portEdits[port.id],
                            owner: e.target.value,
                          },
                        })
                      }
                    />
                    <select
                      aria-label={`Environment for ${port.name}`}
                      value={portEdits[port.id]?.environment || "Not selected"}
                      onChange={(e) =>
                        setPortEdits({
                          ...portEdits,
                          [port.id]: {
                            ...portEdits[port.id],
                            environment: e.target.value,
                          },
                        })
                      }
                    >
                      <option>Not selected</option>
                      <option>Sandbox</option>
                      <option>Pilot</option>
                      <option>Production</option>
                    </select>
                    <select
                      aria-label={`Metadata state for ${port.name}`}
                      value={
                        portEdits[port.id]?.metadataState || "Unconfigured"
                      }
                      onChange={(e) =>
                        setPortEdits({
                          ...portEdits,
                          [port.id]: {
                            ...portEdits[port.id],
                            metadataState: e.target.value,
                          },
                        })
                      }
                    >
                      <option>Unconfigured</option>
                      <option>Standby</option>
                      <option>Exception</option>
                    </select>
                    <input
                      aria-label={`Support contact for ${port.name}`}
                      placeholder="Support contact"
                      value={portEdits[port.id]?.supportContact || ""}
                      onChange={(e) =>
                        setPortEdits({
                          ...portEdits,
                          [port.id]: {
                            ...portEdits[port.id],
                            supportContact: e.target.value,
                          },
                        })
                      }
                    />
                    <Button variant="secondary" onClick={() => savePort(port)}>
                      Save metadata
                    </Button>
                    {["PORT-01", "PORT-02", "PORT-04", "PORT-06"].includes(port.id) && (
                      <Button
                        variant={port.connectionState === "Enabled" ? "quiet" : "secondary"}
                        onClick={() => setPortConnection(port, port.connectionState !== "Enabled")}
                      >
                        {port.connectionState === "Enabled" ? "Disable endpoint" : "Enable endpoint"}
                      </Button>
                    )}
                    <small>
                      Last checked:{" "}
                      {port.lastCheckedAt
                        ? formatDate(port.lastCheckedAt)
                        : "Not checked"}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Exception queue</p>
                <h2>Integration exceptions</h2>
              </div>
              <ClipboardList size={20} />
            </div>
            {exceptionMessage && <InlineNotice message={exceptionMessage} />}
            <form className="inline-form" onSubmit={queueException}>
              <select
                aria-label="Exception port"
                value={exceptionForm.portId}
                onChange={(e) =>
                  setExceptionForm({ ...exceptionForm, portId: e.target.value })
                }
              >
                {workspace.ports.map((port: NeutralIntegrationPort) => (
                  <option key={port.id} value={port.id}>
                    {port.name}
                  </option>
                ))}
              </select>
              <input
                required
                aria-label="Exception summary"
                placeholder="Exception summary"
                value={exceptionForm.summary}
                onChange={(e) =>
                  setExceptionForm({
                    ...exceptionForm,
                    summary: e.target.value,
                  })
                }
              />
              <Button type="submit">Queue exception</Button>
            </form>
            {workspace.integrationExceptions.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="No integration exceptions"
                body="Exceptions will remain local and carry a correlation reference."
              />
            ) : (
              <div className="responsive-table">
                <table>
                  <thead>
                    <tr>
                      <th>Exception</th>
                      <th>Port</th>
                      <th>Correlation</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.integrationExceptions.map(
                      (item: IntegrationException) => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.id}</strong>
                            <small>{item.summary}</small>
                          </td>
                          <td>
                            {workspace.ports.find(
                              (port: NeutralIntegrationPort) =>
                                port.id === item.portId,
                            )?.name || item.portId}
                          </td>
                          <td>{item.correlationId}</td>
                          <td>
                            <select
                              aria-label={`State for ${item.id}`}
                              value={item.state}
                              onChange={async (e) => {
                                try {
                                  await api.updateIntegrationExceptionState(
                                    item.id,
                                    e.target
                                      .value as IntegrationException["state"],
                                  );
                                  await refresh();
                                } catch (err: any) {
                                  setExceptionMessage(err.message);
                                }
                              }}
                            >
                              <option>Open</option>
                              <option>Acknowledged</option>
                              <option>Resolved</option>
                            </select>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function AdminScreen({ workspace, user, refresh }: any) {
  return (
    <BrokerageAdminScreen workspace={workspace} user={user} refresh={refresh} />
  );
}

function SaveIcon() { return <Check size={16} />; }
function SlaPanel({ preferences, refresh }: any) { const [form, setForm] = useState(preferences); const [message, setMessage] = useState('Local-only settings are persisted by the prototype server.'); const save = async () => { try { await api.updateSlaPreferences(form); setMessage('SLA preferences saved on the server.'); await refresh(); } catch (err: any) { setMessage(err.message); } }; return <section className="panel stack-form"><p className="callout"><Info size={16} /> {message}</p><div className="two-col"><label>Urgent threshold (hours)<input type="number" min="0" value={form.urgentThresholdHours} onChange={(e) => setForm({ ...form, urgentThresholdHours: Number(e.target.value) })} /></label><label>Overdue threshold (hours)<input type="number" min="0" value={form.overdueThresholdHours} onChange={(e) => setForm({ ...form, overdueThresholdHours: Number(e.target.value) })} /></label><label>Renewal warning window (days)<input type="number" min="0" value={form.renewalWarningDays} onChange={(e) => setForm({ ...form, renewalWarningDays: Number(e.target.value) })} /></label><label>Dashboard priority ordering<select value={form.dashboardPriorityOrdering} onChange={(e) => setForm({ ...form, dashboardPriorityOrdering: e.target.value })}><option value="urgent-first">Urgent first</option><option value="date-first">Date first</option></select></label></div><Button onClick={save}><Check size={16} /> Save preferences</Button></section>; }

export default App;
