import { Button } from '../ui/kit';
import { Avatar } from './avatar';
import { useIsMobileViewport } from './viewport';
import { DropdownMenu, type MenuItem } from '../ui/overlay-kit';
import { Icon } from '../ui/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import appLogo from '../../assets/logo.png';
import { useHomeContentQuery, useMeQuery } from './reference';
import {
    blocksPath,
    calendarPath,
    departmentsPath,
    homeContentPath,
    homePath,
    inventoryPath,
    inventoryLabelsPath,
    inventoryTypesPath,
    profilePath,
    programsPath,
    rosterPath,
    sharePath,
    trashPath,
    usersPath,
} from '../paths';
import { canApprove, canManageConfig, canSeeInventoryCatalog, canSeeRoster } from '../workflows';
import { readLastRequestKind, requestKindPath } from './request-kind';
import { isViewVisible, sortByViewOrder, visibleRequestKinds, type HideableView } from './views';
import { inventoryKindPath, readLastInventoryKind, visibleInventoryKinds } from './inventory-kind';
import { currentUserEmail, signOutAndReload } from '../supabase';
import { showErrorAlert } from './feedback';
import { roleLabel } from './styles';
import { isUpdatePending } from './app-update';
import { toggleTheme, useTheme } from './theme';
import { APP_LOADING_EVENT, AppLoading } from './app-loading';

// `also` lists other paths that keep the item selected (Requests covers both the
// Programs and the Inventory board). `views` are the settings that hide and order
// the item (Other settings): the item hides when all of them are hidden and sits
// where the first of them does. Items without `views` always show, after the rest.
type NavItem = {
    key: string;
    to: string;
    label: string;
    icon?: ReactNode;
    also?: string[];
    views?: HideableView[];
};

const primaryNavItems: NavItem[] = [
    {
        key: 'requests',
        to: programsPath,
        label: 'Requests',
        icon: <Icon name="appstore" />,
        also: [inventoryPath],
        views: ['programs', 'inventory'],
    },
    {
        key: 'calendar',
        to: calendarPath,
        label: 'Calendar',
        icon: <Icon name="calendar" />,
        views: ['calendar'],
    },
];

// The roster and the inventory catalogue are for every role except ordinary
// users. The remaining configuration entries are admin/approver-only.
const configNavItems: NavItem[] = [
    {
        key: 'roster',
        to: rosterPath,
        label: 'Roster',
        icon: <Icon name="schedule" />,
        views: ['roster'],
    },
    { key: 'users', to: usersPath, label: 'Users', icon: <Icon name="team" /> },
    {
        key: 'departments',
        to: departmentsPath,
        label: 'Departments',
        icon: <Icon name="apartment" />,
    },
    {
        key: 'inventory-types',
        to: inventoryTypesPath,
        label: 'Inventory',
        icon: <Icon name="tags" />,
        also: [inventoryLabelsPath],
        views: ['inventory-types', 'inventory-labels'],
    },
    {
        key: 'blocks',
        to: blocksPath,
        label: 'Blocks',
        icon: <Icon name="block" />,
        views: ['blocks'],
    },
    {
        key: 'home-content',
        to: homeContentPath,
        label: 'Other settings',
        icon: <Icon name="settings" />,
    },
    // Administrators only (restoring can bring back users and the catalogue).
    { key: 'trash', to: trashPath, label: 'Trash', icon: <Icon name="trash" /> },
];

// Navigation. Every destination is one list in menu order: the views in the order
// an admin chose (Other settings), then the pages only admins and approvers see.
// Mobile (bottom dock) shows Home, then the first three destinations that are not
// hidden, and puts the rest behind "More". Wider screens list every destination in a sidebar,
// which narrows to a rail of icons below 1280px (see .app-sidebar in input.css).
// Always first and never hidden, so it is not part of the list an admin orders.
const HOME_ITEM: NavItem = { key: 'home', to: homePath, label: 'Home', icon: <Icon name="home" /> };
const navItems = [...primaryNavItems, ...configNavItems];
const DOCK_SLOTS = 3;
// For admins and approvers only (Trash for admins only). All but Blocks sit
// under a "Configuration" heading in the sidebar and the More menu; Blocks is a view, so it
// follows the chosen order.
const adminNavKeys = new Set(['users', 'departments', 'blocks', 'home-content', 'trash']);
const configNavKeys = new Set(['users', 'departments', 'home-content', 'trash']);

// A plain pathname.startsWith(base) would also match e.g. /inventory-types
// for base '/inventory' — this requires the match to land on a segment
// boundary instead.
function isPathSection(pathname: string, base: string): boolean {
    return pathname === base || pathname.startsWith(`${base}/`);
}

// Mirrors router.ts's old renderCurrentSection class-toggling, computed from
// the URL instead of imperatively — see build-tools/layout.test.mjs, which
// asserts on these exact class names.
function contentClassName(pathname: string): string {
    const isHome = pathname === homePath;
    const isWorkbench =
        isPathSection(pathname, inventoryPath) || isPathSection(pathname, programsPath);
    const isUsers = isPathSection(pathname, usersPath);
    const isDepartments = isPathSection(pathname, departmentsPath);
    // The inventory labels page is as wide as the types page.
    const isInventoryTypes =
        isPathSection(pathname, inventoryTypesPath) || isPathSection(pathname, inventoryLabelsPath);
    const isSettings =
        isUsers ||
        isDepartments ||
        isInventoryTypes ||
        isPathSection(pathname, blocksPath) ||
        isPathSection(pathname, homeContentPath) ||
        isPathSection(pathname, trashPath);
    const isEdgeToEdge = isWorkbench;
    return [
        'app-content',
        isHome && 'app-content-home',
        isEdgeToEdge && 'app-content-edge',
        isSettings && !isInventoryTypes && 'app-content-settings',
        isDepartments && 'app-content-departments',
        isUsers && 'app-content-users',
        isInventoryTypes && 'app-content-inventory-types',
        !isHome && !isEdgeToEdge && 'mx-auto',
        !isHome && !isEdgeToEdge && !isSettings && 'max-w-[50rem]',
    ]
        .filter(Boolean)
        .join(' ');
}

export function Shell({ children }: { children?: ReactNode }) {
    // Both are loaded before the app draws its routes (app.tsx); until then, or
    // if they fail, the shell shows without navigation.
    const me = useMeQuery().data;
    const homeContent = useHomeContentQuery().data;
    const location = useLocation();
    const navigationType = useNavigationType();
    const navigate = useNavigate();
    const contentRef = useRef<HTMLDivElement>(null);
    const scrollPositions = useRef(new Map<string, number>());
    const currentPathname = useRef(location.pathname);
    currentPathname.current = location.pathname;
    const [refreshing, setRefreshing] = useState(false);
    const mobile = useIsMobileViewport();
    const theme = useTheme();
    const themeLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    const themeIcon = theme === 'dark' ? 'sun' : 'moon';
    const queryClient = useQueryClient();
    const [appLoading, setAppLoading] = useState(false);
    const [userEmail, setUserEmail] = useState<string | null>(null);
    const isRegistered = Boolean(me?.Phone);
    // Authentication has already completed before Shell mounts. The primary
    // navigation waits for the person's role and
    // which views an admin hid; drawing it earlier showed every link and then
    // removed some once the data arrived.
    const showPrimaryNav = Boolean(me && homeContent) && (Boolean(userEmail) || isRegistered);
    const canOpenConfig = me ? canApprove(me) : false;
    const visibleKinds = visibleRequestKinds(homeContent);
    const visibleInventory = visibleInventoryKinds(homeContent);
    const isShown = (item: NavItem) => {
        if (adminNavKeys.has(item.key) && !canOpenConfig) return false;
        if (item.key === 'trash' && !(me && canManageConfig(me))) return false;
        if (item.key === 'inventory-types' && !(me && canSeeInventoryCatalog(me))) return false;
        if (item.key === 'roster' && !(me && canSeeRoster(me))) return false;
        return !item.views || item.views.some((view) => isViewVisible(homeContent, view));
    };
    const shownItems = sortByViewOrder(homeContent, navItems.filter(isShown), (item) => item.views);

    useEffect(() => {
        const syncAppLoading = (event: Event) =>
            setAppLoading((event as CustomEvent<boolean>).detail === true);
        window.addEventListener(APP_LOADING_EVENT, syncAppLoading);
        // Shell only ever mounts once boot() has confirmed a Supabase session
        // exists, so this reflects who is signed in even when the call
        // that fills in role/name fails (e.g. an access-restriction error).
        void currentUserEmail().then(setUserEmail);
        return () => {
            window.removeEventListener(APP_LOADING_EVENT, syncAppLoading);
        };
    }, []);

    // The scrolling element (.app-content) is shared by every route, so its
    // scroll offset would otherwise carry over. New pushes (e.g. opening a
    // detail page) start at the top; back/forward and replace navigations
    // (e.g. closing a detail page) return to where the page was left.
    useLayoutEffect(() => {
        const el = contentRef.current;
        if (!el) return;
        el.scrollTop =
            navigationType === 'PUSH' ? 0 : (scrollPositions.current.get(location.pathname) ?? 0);
    }, [location.key, location.pathname, navigationType]);

    const isCurrent = (item: NavItem) =>
        [item.to, ...(item.also ?? [])].some((base) => isPathSection(location.pathname, base));
    // The Requests tab stays on the board that is open and otherwise opens the
    // kind of request the person looked at last.
    const navTarget = (item: NavItem): string => {
        if (item.key === 'inventory-types') {
            // Inventory likewise stays on the kind that is open, else the last one.
            if (isPathSection(location.pathname, inventoryLabelsPath)) return inventoryLabelsPath;
            if (isPathSection(location.pathname, inventoryTypesPath)) return inventoryTypesPath;
            const lastKind = readLastInventoryKind();
            return inventoryKindPath(
                visibleInventory.includes(lastKind) ? lastKind : (visibleInventory[0] ?? lastKind),
            );
        }
        if (item.key !== 'requests') return item.to;
        if (isPathSection(location.pathname, inventoryPath)) return inventoryPath;
        if (isPathSection(location.pathname, programsPath)) return programsPath;
        const last = readLastRequestKind();
        return requestKindPath(visibleKinds.includes(last) ? last : (visibleKinds[0] ?? last));
    };
    // shownItems is every destination in menu order, so after Home the dock takes
    // the first few of them and the rest go behind More.
    const dockItems = [HOME_ITEM, ...shownItems.slice(0, DOCK_SLOTS)];
    const dockMoreItems = shownItems.slice(DOCK_SLOTS);
    const dockSelectedKey = dockItems.find(isCurrent)?.key;
    const dockMoreSelected = dockMoreItems.some(isCurrent);
    // Menu rows for the given destinations; the admin-only ones sit under a
    // "Configuration" heading.
    const buildMoreMenu = (items: NavItem[]): MenuItem[] => {
        const menu: MenuItem[] = [];
        let headed = false;
        for (const item of items) {
            if (configNavKeys.has(item.key) && !headed) {
                headed = true;
                if (menu.length) menu.push({ type: 'divider' });
                menu.push({ type: 'label', label: 'Configuration' });
            }
            menu.push({
                key: navTarget(item),
                label: item.label,
                icon: item.icon,
                selected: isCurrent(item),
            });
        }
        return menu;
    };
    const profileMenuItems: MenuItem[] = [
        { type: 'label', label: me?.Name || userEmail, description: userEmail },
        { type: 'divider' },
        ...(isRegistered
            ? [{ key: profilePath, label: 'Profile', icon: <Icon name="user" /> }]
            : []),
        ...(isRegistered
            ? [{ key: sharePath, label: 'Share Setu', icon: <Icon name="external" /> }]
            : []),
        // Wider screens have a button for it in the sidebar.
        ...(mobile ? [{ key: 'theme', label: themeLabel, icon: <Icon name={themeIcon} /> }] : []),
        { key: 'logout', label: 'Log out', icon: <Icon name="logout" /> },
    ];

    const refresh = async () => {
        if (refreshing) return;
        // A new version is waiting: refetching data would still run the old scripts.
        if (isUpdatePending()) {
            window.location.reload();
            return;
        }
        setRefreshing(true);
        try {
            // The query cache is the only copy of the data: refetch whatever is
            // on screen, and the rest the next time it opens.
            await queryClient.invalidateQueries();
        } catch (err) {
            showErrorAlert(err);
        } finally {
            setRefreshing(false);
        }
    };

    // On a phone the header names the open page, so pages do not spend a line on it.
    const pageLabel = [HOME_ITEM, ...navItems].find(isCurrent)?.label ?? 'Setu';
    const brand = (
        <Link to={homePath} className="app-brand" aria-label="Setu home">
            <img className="app-brand-logo" src={appLogo} alt="" />
            {!mobile && <span className="app-nav-label">Setu</span>}
        </Link>
    );
    const tools = (
        <div className="app-tools">
            {isRegistered && (
                <Button
                    type="text"
                    icon={<Icon name="reload" spin={refreshing} />}
                    onClick={() => void refresh()}
                    aria-label="Refresh app"
                    title="Refresh app"
                />
            )}
            {!mobile && (
                <Button
                    type="text"
                    icon={<Icon name={themeIcon} />}
                    onClick={toggleTheme}
                    aria-label={themeLabel}
                    title={themeLabel}
                />
            )}
        </div>
    );
    const profileMenu = userEmail && (
        <DropdownMenu
            className={mobile ? undefined : 'min-w-0'}
            align={mobile ? 'end' : 'start'}
            placement={mobile ? 'bottom' : 'top'}
            items={profileMenuItems}
            onSelect={(key) => {
                if (key === 'logout') void signOutAndReload();
                else if (key === 'theme') toggleTheme();
                else navigate(key);
            }}>
            <button
                type="button"
                aria-haspopup="menu"
                aria-label="Profile menu"
                title={me?.Name || userEmail}
                className="app-profile">
                <Avatar
                    name={me?.Name}
                    email={userEmail}
                    className="bg-accent/10 text-accent max-md:size-9"
                />
                {!mobile && (
                    <span className="app-nav-label min-w-0 text-left">
                        <span className="block truncate text-[13px] font-medium">
                            {me?.Name || userEmail}
                        </span>
                        {me && (
                            <span className="block truncate text-xs text-steel">
                                {roleLabel(me.Role)}
                            </span>
                        )}
                    </span>
                )}
            </button>
        </DropdownMenu>
    );
    const sidebarLink = (item: NavItem, to: string, current: boolean) => (
        <Link
            key={item.key}
            to={to}
            title={item.label}
            aria-current={current ? 'page' : undefined}
            className="app-nav-item">
            {item.icon}
            <span className="app-nav-label">{item.label}</span>
        </Link>
    );
    const sidebarItems = (configuration: boolean) =>
        shownItems
            .filter((item) => configNavKeys.has(item.key) === configuration)
            .map((item) => sidebarLink(item, navTarget(item), isCurrent(item)));
    const configLinks = sidebarItems(true);

    return (
        <div className="app-layout">
            {mobile ? (
                <header className="app-header print:hidden">
                    <div className="flex min-w-0 items-center gap-2.5">
                        {brand}
                        {/* Each page has this as its (visually hidden) heading. */}
                        <span aria-hidden="true" className="truncate text-lg font-semibold">
                            {pageLabel}
                        </span>
                    </div>
                    <div className="app-actions">
                        {tools}
                        {profileMenu}
                    </div>
                </header>
            ) : (
                <aside className="app-sidebar print:hidden">
                    {brand}
                    {showPrimaryNav && (
                        <nav aria-label="Primary" className="app-nav">
                            {sidebarLink(HOME_ITEM, homePath, location.pathname === homePath)}
                            {sidebarItems(false)}
                            {configLinks.length > 0 && (
                                <div className="app-nav-heading">
                                    <span className="app-nav-label">Configuration</span>
                                </div>
                            )}
                            {configLinks}
                        </nav>
                    )}
                    <div className="app-sidebar-footer">
                        {profileMenu}
                        {tools}
                    </div>
                </aside>
            )}
            <main
                ref={contentRef}
                className={contentClassName(location.pathname)}
                onScroll={(event) =>
                    scrollPositions.current.set(
                        currentPathname.current,
                        event.currentTarget.scrollTop,
                    )
                }>
                {children ?? <Outlet />}
            </main>
            {appLoading && <AppLoading />}
            {showPrimaryNav && (
                <nav id="mobile-dock" className="app-mobile-menu" aria-label="Main navigation">
                    {dockItems.map((item) => (
                        <Link
                            key={item.key}
                            to={navTarget(item)}
                            aria-current={dockSelectedKey === item.key ? 'page' : undefined}
                            className={`app-mobile-nav-item${
                                dockSelectedKey === item.key ? ' is-selected' : ''
                            }`}>
                            {item.icon}
                            <span>{item.label}</span>
                        </Link>
                    ))}
                    {dockMoreItems.length > 0 && (
                        <DropdownMenu
                            className="flex min-w-0 flex-1"
                            placement="top"
                            items={buildMoreMenu(dockMoreItems)}
                            onSelect={navigate}>
                            <button
                                type="button"
                                aria-haspopup="menu"
                                className={`app-mobile-nav-item w-full${
                                    dockMoreSelected ? ' is-selected' : ''
                                }`}>
                                <Icon name="more" />
                                <span>More</span>
                            </button>
                        </DropdownMenu>
                    )}
                </nav>
            )}
        </div>
    );
}
