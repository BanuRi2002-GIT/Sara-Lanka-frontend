import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../../api';
import { SHOP_NAME } from '../../config/shop';
import { APP_BASE } from '../../config/paths';
import { tr, getLang, setLang, LANGUAGES } from '../../i18n';
import { flushSaleQueue } from '../SalesEntry/saleQueue';
import { clearMasterLists } from '../../lib/masterCache';

// Report windows (with the Excel / PDF libraries they use) load when they are first opened, so the
// billing screen starts without them
const ItemReportModal = lazy(() => import('../Itemrepo/ItemReportModal'));
const WeightReportModal = lazy(() => import('../WeightReport/WeightReportModal'));
const GrnSaleReportModal = lazy(() => import('../GrnSale/ReportModal'));
const GrnReportModal = lazy(() => import('../GrnReport/GrnReportModal'));
const SalesAdjustmentReportModal = lazy(() => import('../SalesAdjustmentReport/SalesAdjustmentReportModal'));
const GrnSalesOverviewReport = lazy(() => import('../GrnSalesOverview/GrnSalesOverviewReport'));
const GrnSalesOverviewReport2 = lazy(() => import('../GrnSalesOverview/GrnSalesOverviewReport2'));
const SalesReportModal = lazy(() => import('../SalesReport/SalesReportModal'));
const DayProcessModal = lazy(() => import('../Modals/DayProcessModal'));
const PriceSummaryModal = lazy(() => import('../PriceSummary/PriceSummaryModal'));
const IncomeExpenseModal = lazy(() => import('../IncomeExpense/IncomeExpenseModal'));
const EmailSettingsPanel = lazy(() => import('./EmailSettingsPanel'));
const LoanSmsPanel = lazy(() => import('../LoanManager/LoanSmsPanel').then(({ default: Panel, LOAN_SMS_CSS }) => ({
    default: (props) => (<><style>{LOAN_SMS_CSS}</style><Panel {...props} /></>),
})));

// Nothing until the window is opened the first time; kept after that, so it remembers what was typed in it
const OnceOpened = ({ as: Window, ...props }) => {
    const [opened, setOpened] = useState(false);
    if (props.isOpen && !opened) setOpened(true);
    return opened || props.isOpen ? <Suspense fallback={null}><Window {...props} /></Suspense> : null;
};

const Layout = ({ children, billSize, handleBillSizeChange, printMode, setPrintMode }) => {
    const location = useLocation();
    const navigate = useNavigate();

    // Get base URL dynamically
    const getBaseUrl = () => `${window.location.origin}${APP_BASE}`;

    const BASE_URL = getBaseUrl();

    // Check if current page should hide the navbar (Supplier Report pages)
    const hideNavbarRoutes = [
        '/supplierreport',
        '/suppliers/printed-report',
        '/supplier-finalreport'
    ];
    const shouldHideNavbar = hideNavbarRoutes.includes(location.pathname);
    const isSalesEntryPage = location.pathname === '/sales' || location.pathname === '/sales-entry';
    const isGraphOpen = new URLSearchParams(location.search).get('view') === 'graph'; // today's sales graph on the billing screen

    // === Modal States ===
    const [isItemReportModalOpen, setIsItemReportModalOpen] = useState(false);
    const [isWeightReportModalOpen, setIsWeightReportModalOpen] = useState(false);
    const [isGrnSaleReportModalOpen, setIsGrnSaleReportModalOpen] = useState(false);
    const [isSalesAdjustmentReportModalOpen, setIsSalesAdjustmentReportModalOpen] = useState(false);
    const [isGrnSalesOverviewReportOpen, setIsGrnSalesOverviewReportOpen] = useState(false);
    const [isGrnSalesOverviewReport2Open, setIsGrnSalesOverviewReport2Open] = useState(false);
    const [isSalesReportModalOpen, setIsSalesReportModalOpen] = useState(false);
    const [isGrnReportModalOpen, setIsGrnReportModalOpen] = useState(false);
    const [isDayProcessModalOpen, setIsDayProcessModalOpen] = useState(false);
    const [isSmsPanelOpen, setIsSmsPanelOpen] = useState(false); // 📱 text.lk SMS settings
    const [isPriceSummaryOpen, setIsPriceSummaryOpen] = useState(false); // මිල එකතුව report
    const [isIncomeExpenseOpen, setIsIncomeExpenseOpen] = useState(false); // ආදායම/වියදම dashboard
    const [isEmailPanelOpen, setIsEmailPanelOpen] = useState(false); // 📧 report email recipients

    // === Mobile nav collapse ===
    const [isNavOpen, setIsNavOpen] = useState(false);
    useEffect(() => { setIsNavOpen(false); }, [location.pathname]);

    // === User & Settings State ===
    const [user, setUser] = useState(null);
    const [settingValue, setSettingValue] = useState('');

    // === Bottom Password States ===
    const [bottomPassword, setBottomPassword] = useState('');
    const [isBottomUnlocked, setIsBottomUnlocked] = useState(true);

    // === Local Print Mode State with localStorage persistence ===
    const [localPrintMode, setLocalPrintMode] = useState(() => {
        // Try to get saved print mode from localStorage
        const savedPrintMode = localStorage.getItem('printMode');
        // Return saved value if exists, otherwise default to 'thermal'
        return savedPrintMode || 'thermal';
    });

    useEffect(() => {
        // 1. Handle User Session
        const storedUser = localStorage.getItem('user');
        if (storedUser) {
            setUser(JSON.parse(storedUser));
        } else {
            // Redirect to hosted system login
            window.location.href = `${BASE_URL}/login`;
        }

        // 2. Fetch Setting Value
        const fetchSettings = async () => {
            try {
                const response = await api.get('/settings');
                if (response.data) {
                    setSettingValue(response.data.value || response.data[0]?.value || '');
                }
            } catch (error) {
                console.error("Error fetching settings data:", error);
            }
        };

        fetchSettings();
    }, [BASE_URL]);

    // Sync local print mode with parent component if setPrintMode is provided
    useEffect(() => {
        if (setPrintMode && typeof setPrintMode === 'function') {
            setPrintMode(localPrintMode);
        }
    }, [localPrintMode, setPrintMode]);

    const handleLogout = async () => {
        // Save waiting bill lines while still logged in; any left over are sent at the next login
        await flushSaleQueue(5000);
        localStorage.removeItem('user');
        localStorage.removeItem('token');
        clearMasterLists();
        // Redirect to hosted system login
        window.location.href = `${BASE_URL}/login`;
    };

    // === Modal Handlers ===
    const openItemReportModal = () => setIsItemReportModalOpen(true);
    const closeItemReportModal = () => setIsItemReportModalOpen(false);
    const openWeightReportModal = () => setIsWeightReportModalOpen(true);
    const closeWeightReportModal = () => setIsWeightReportModalOpen(false);
    const openGrnSaleReportModal = () => setIsGrnSaleReportModalOpen(true);
    const closeGrnSaleReportModal = () => setIsGrnSaleReportModalOpen(false);
    const openSalesAdjustmentReportModal = () => setIsSalesAdjustmentReportModalOpen(true);
    const closeSalesAdjustmentReportModal = () => setIsSalesAdjustmentReportModalOpen(false);
    const openGrnSalesOverviewReport = () => setIsGrnSalesOverviewReportOpen(true);
    const closeGrnSalesOverviewReport = () => setIsGrnSalesOverviewReportOpen(false);
    const openGrnSalesOverviewReport2 = () => setIsGrnSalesOverviewReport2Open(true);
    const closeGrnSalesOverviewReport2 = () => setIsGrnSalesOverviewReport2Open(false);
    const openSalesReportModal = () => setIsSalesReportModalOpen(true);
    const closeSalesReportModal = () => setIsSalesReportModalOpen(false);
    const openGrnReportModal = () => setIsGrnReportModalOpen(true);
    const closeGrnReportModal = () => setIsGrnReportModalOpen(false);
    const openDayProcessModal = () => setIsDayProcessModalOpen(true);
    const closeDayProcessModal = () => setIsDayProcessModalOpen(false);

    const handleProfitReportClick = () => {
        window.location.href = `${BASE_URL}/supplier-profit`;
    };

    const handleSupplierReportClick = () => {
        navigate('/reports/supplier');
    };

    const navTextBtn = {
        background: "none",
        border: "none",
        color: "#fff",
        fontWeight: "700",
        fontSize: "14px",
        margin: "0 clamp(10px, 2vw, 28px)",
        padding: "0",
        cursor: "pointer",
        whiteSpace: "nowrap"
    };

    const handleBottomPasswordChange = (e) => {
        setBottomPassword(e.target.value);
    };

    // Handle print mode change with persistence
    const handlePrintModeChange = (e) => {
        const newMode = e.target.value;
        setLocalPrintMode(newMode);
        // Save to localStorage
        localStorage.setItem('printMode', newMode);
        
        // Also update parent component if setPrintMode is provided
        if (setPrintMode && typeof setPrintMode === 'function') {
            setPrintMode(newMode);
        }
    };

    // Router basename already adds APP_BASE
    const navigateTo = (path) => navigate(path);

    return (
        <div>
            {/* === Top Navigation Bar - Hidden on Supplier Report pages === */}
            {!shouldHideNavbar && (
                <nav className="navbar navbar-expand-lg navbar-dark fixed-top layout-top-nav" style={{ backgroundColor: '#000000', borderBottom: '4px solid #008080', width: '100%', zIndex: 1030 }}>
                    <style>{TOP_NAV_CSS}</style>
                    <div className="container-fluid">
                        <Link className="navbar-brand fw-bold d-flex align-items-center me-3" to="/">
                            <i className="material-icons align-middle me-2">warehouse</i>
                            {SHOP_NAME}
                        </Link>
                        <button
                            className="navbar-toggler"
                            type="button"
                            aria-controls="layoutTopNav"
                            aria-expanded={isNavOpen}
                            aria-label="Toggle navigation"
                            onClick={() => setIsNavOpen(o => !o)}
                        >
                            <span className="navbar-toggler-icon"></span>
                        </button>

                        <div id="layoutTopNav" className={`collapse navbar-collapse layout-top-collapse ${isNavOpen ? 'show' : ''}`}>
                        <div className="d-flex flex-column flex-lg-row align-items-start align-items-lg-center flex-grow-1 gap-2 gap-lg-0">
                            <div className="navbar-nav d-flex flex-row flex-wrap align-items-center gap-2 gap-lg-0">
                                <div className="nav-item dropdown mx-1">
                                    <button className="btn btn-outline-light btn-sm dropdown-toggle" id="masterDropdown" data-bs-toggle="dropdown" aria-expanded="false">
                                        <i className="material-icons align-middle me-1">menu_book</i> {tr("ප්‍රධාන ගොනුව")}
                                    </button>
                                    <ul className="dropdown-menu dropdown-menu-dark" aria-labelledby="masterDropdown">
                                        <li><Link to="/customers" className="dropdown-item"><i className="material-icons align-middle me-1">people</i> {tr("පාරිභෝගිකයින්")}</Link></li>
                                        <li><Link to="/items" className="dropdown-item"><i className="material-icons align-middle me-1">inventory_2</i> {tr("භාණ්ඩ")}</Link></li>
                                        <li><Link to="/suppliers" className="dropdown-item"><i className="material-icons align-middle me-1">local_shipping</i> {tr("සැපයුම්කරුවන්")}</Link></li>
                                        <li><Link to="/commissions" className="dropdown-item"><i className="material-icons align-middle me-1">attach_money</i>{tr("කොමිස් මුදල්")}</Link></li>
                                        <li><Link to="/reports/printed-sales" className="dropdown-item flex items-center"><i className="material-icons me-1">analytics</i>{tr("ප්‍රින්ට් කළ වාර්තා")}</Link></li>
                                        <li><Link to="/reports/printed-sales2" className="dropdown-item flex items-center"><i className="material-icons me-1">analytics</i>{tr("ප්‍රින්ට් කළ වාර්තා 2")}</Link></li>
                                        <li><hr className="dropdown-divider" /></li>
                                        <li>
                                            <button type="button" className="dropdown-item text-warning" onClick={() => navigateTo('/customers-loans/report')}>
                                                <i className="material-icons align-middle me-1 text-warning">account_balance</i> {tr("ණය වාර්තාව")}
                                            </button>
                                        </li>
                                    </ul>
                                </div>

                                {user?.role !== 'Admin' && (
                                    <>
                                        <Link to="/customers-loans" className="btn btn-outline-success btn-sm mx-1" style={{ fontWeight: 'bold', color: '#fff' }}>{tr("ණය දීම/ගැනීම")}</Link>
                                        <Link to="/supplierreport" className="btn btn-outline-success btn-sm mx-1" style={{ fontWeight: 'bold', color: '#fff' }}>{tr("සැපයුම්කරු බිල්පත්")}</Link>
                                        <button type="button" className="btn btn-outline-success btn-sm mx-1" style={{ fontWeight: 'bold', color: '#fff' }} onClick={openDayProcessModal}>{tr("දින අවසාන ක්‍රියාවලිය")}</button>
                                    </>
                                )}
                            </div>

                            {isSalesEntryPage && (
                                <button
                                    key={isGraphOpen ? 'billing' : 'graph'} // a new button each time, as Chrome's translate blocks changing its text
                                    type="button"
                                    className={`btn btn-sm ms-1 me-2 ${isGraphOpen ? 'btn-light' : 'btn-info'}`}
                                    style={{ fontWeight: 'bold' }}
                                    aria-pressed={isGraphOpen}
                                    onClick={() => { setIsNavOpen(false); navigate(isGraphOpen ? location.pathname : `${location.pathname}?view=graph`, { replace: true }); }}
                                    title={isGraphOpen ? tr("බිල් කිරීමට") : tr("අද විකුණුම්")}
                                >
                                    {isGraphOpen ? `🧾 ${tr("බිල්")}` : `📈 ${tr("ප්‍රස්ථාරය")}`}
                                </button>
                            )}

                            {/* Print Mode and Bill Size Controls - Only show on Sales Entry page */}
                            {isSalesEntryPage && user?.role !== 'Admin' && (
                                <div className="d-flex align-items-center me-3 ms-lg-2 top-nav-print">
                                    <label className="text-white me-1 top-nav-label" style={{ fontSize: '0.9rem', whiteSpace: 'nowrap' }}>Print:</label>
                                    <select
                                        value={localPrintMode}
                                        onChange={handlePrintModeChange}
                                        className="form-select form-select-sm me-2"
                                        style={{ width: '100px', backgroundColor: '#000080', color: 'white', border: '1px solid #4a5568' }}
                                    >
                                        <option value="thermal">Thermal</option>
                                        <option value="a4">A4 Paper</option>
                                    </select>

                                    {/* Only show Bill Size selector when in Thermal mode */}
                                   
                                </div>
                            )}
                        </div>

                        {user && (
                            <div className="d-flex align-items-center text-white py-2 py-lg-0 top-nav-right">
                                <span className="me-2 fw-bold top-nav-date" style={{ color: '#ff4444', fontSize: '1.1rem', whiteSpace: 'nowrap' }}>{settingValue}</span>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-warning me-2"
                                    style={{ fontWeight: 'bold' }}
                                    onClick={() => setIsIncomeExpenseOpen(true)}
                                    title={tr("ණය, වියදම්, වැටුප්, ආදායම")}
                                >
                                    💰 {tr("ආදායම/වියදම")}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-light me-3"
                                    style={{ fontWeight: 'bold' }}
                                    onClick={() => setIsSmsPanelOpen(true)}
                                    title={tr("SMS සැකසුම් (text.lk)")}
                                >
                                    📱 SMS
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-light me-3"
                                    style={{ fontWeight: 'bold' }}
                                    onClick={() => setIsEmailPanelOpen(true)}
                                    title={tr("ඊමේල් සැකසුම්")}
                                >
                                    📧 {tr("ඊමේල්")}
                                </button>
                                <div className="btn-group btn-group-sm me-3" role="group" aria-label="Language">
                                    <button
                                        type="button"
                                        className={`btn ${getLang() === LANGUAGES.EN ? 'btn-light' : 'btn-outline-light'}`}
                                        style={{ fontWeight: 'bold' }}
                                        onClick={() => setLang(LANGUAGES.EN)}
                                        title="English"
                                    >
                                        EN
                                    </button>
                                    <button
                                        type="button"
                                        className={`btn ${getLang() === LANGUAGES.SI ? 'btn-light' : 'btn-outline-light'}`}
                                        style={{ fontWeight: 'bold' }}
                                        onClick={() => setLang(LANGUAGES.SI)}
                                        title="සිංහල"
                                    >
                                        සිං
                                    </button>
                                </div>
                                <button onClick={handleLogout} className="btn btn-sm btn-outline-light" style={{ fontWeight: 'bold' }}>Logout</button>
                            </div>
                        )}
                        </div>
                    </div>
                </nav>
            )}

            {/* Main Content - adjust top margin when navbar is hidden */}
            <main className={`layout-main ${shouldHideNavbar ? "layout-main--no-nav" : ""} ${isSalesEntryPage ? "p-0" : "container-fluid py-4"}`} style={{ 
                marginTop: shouldHideNavbar ? '20px' : '80px', 
                marginBottom: '80px', 
                width: '100%', 
                maxWidth: isSalesEntryPage ? '100%' : undefined 
            }}>
                {children}
            </main>

            {/* Bottom Navigation Bar - Hidden on Supplier Report pages */}
            {!shouldHideNavbar && (
                <nav className="navbar navbar-dark fixed-bottom layout-bottom-nav" style={{ backgroundColor: '#000000', borderTop: '4px solid #008080', width: '100%', zIndex: 1030 }}>
                    <div className="container-fluid d-flex flex-nowrap justify-content-start align-items-center">
                        <input
                            type="text" data-masked="true" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-lpignore="true" data-1p-ignore="true" data-form-type="other"
                            placeholder="Enter password"
                            value={bottomPassword}
                            onChange={handleBottomPasswordChange}
                            className="form-control form-control-sm me-3"
                            style={{ width: '100px', backgroundColor: '#1a1a1a', color: '#fff', border: '1px solid #008080' }}
                        />
                        
                        {/* Bottom Navigation Buttons */}
                        <button
                            type="button"
                            onClick={openItemReportModal}
                            style={navTextBtn}
                        >
                            {tr("එළවළු")}
                        </button>
                        <button
                            type="button"
                            onClick={openWeightReportModal}
                            style={navTextBtn}
                        >
                            {tr("බර මත")}
                        </button>
                        <button
                            type="button"
                            onClick={openSalesAdjustmentReportModal}
                            style={navTextBtn}
                        >
                            {tr("වෙනස් කිරීම")}
                        </button>
                        <button
                            type="button"
                            onClick={() => window.location.href = `${BASE_URL}/financial-report`}
                            style={navTextBtn}
                        >
                            {tr("ආදායම් / වියදම්")}
                        </button>
                        <button
                            type="button"
                            onClick={openSalesReportModal}
                            style={navTextBtn}
                        >
                            {tr("විකුණුම් වාර්තාව")}
                        </button>
                        <button
                            type="button"
                            onClick={handleProfitReportClick}
                            style={navTextBtn}
                        >
                            {tr("සැපයුම් ලාභ")}
                        </button>
                        <button
                            type="button"
                            onClick={handleSupplierReportClick}
                            style={navTextBtn}
                        >
                            {tr("සැපයුම් වාර්තාව")}
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsPriceSummaryOpen(true)}
                            style={navTextBtn}
                        >
                            {tr("මිල එකතුව")}
                        </button>
                    </div>
                </nav>
            )}
            
            {/* Modals */}
            <OnceOpened as={ItemReportModal} isOpen={isItemReportModalOpen} onClose={closeItemReportModal} onGenerateReport={() => { }} loading={false} />
            <OnceOpened as={WeightReportModal} isOpen={isWeightReportModalOpen} onClose={closeWeightReportModal} />
            <OnceOpened as={GrnSaleReportModal} isOpen={isGrnSaleReportModalOpen} onClose={closeGrnSaleReportModal} />
            <OnceOpened as={SalesAdjustmentReportModal} isOpen={isSalesAdjustmentReportModalOpen} onClose={closeSalesAdjustmentReportModal} />
            <OnceOpened as={GrnSalesOverviewReport} isOpen={isGrnSalesOverviewReportOpen} onClose={closeGrnSalesOverviewReport} />
            <OnceOpened as={GrnSalesOverviewReport2} isOpen={isGrnSalesOverviewReport2Open} onClose={closeGrnSalesOverviewReport2} />
            <OnceOpened as={SalesReportModal} isOpen={isSalesReportModalOpen} onClose={closeSalesReportModal} />
            <OnceOpened as={GrnReportModal} isOpen={isGrnReportModalOpen} onClose={closeGrnReportModal} />
            <OnceOpened as={PriceSummaryModal} isOpen={isPriceSummaryOpen} onClose={() => setIsPriceSummaryOpen(false)} />
            <OnceOpened as={IncomeExpenseModal} isOpen={isIncomeExpenseOpen} onClose={() => setIsIncomeExpenseOpen(false)} />
            {isSmsPanelOpen && (
                <Suspense fallback={null}><LoanSmsPanel onClose={() => setIsSmsPanelOpen(false)} /></Suspense>
            )}
            {isEmailPanelOpen && <Suspense fallback={null}><EmailSettingsPanel onClose={() => setIsEmailPanelOpen(false)} /></Suspense>}
            <OnceOpened as={DayProcessModal} isOpen={isDayProcessModalOpen} onClose={closeDayProcessModal} />
        </div>
    );
};

// Desktop: the whole top bar fits on one line (smaller buttons, tight spacing)
const TOP_NAV_CSS = `
@media (min-width: 992px) {
  .layout-top-nav { padding-top: 4px; padding-bottom: 4px; }
  .layout-top-nav .container-fluid { flex-wrap: nowrap; padding-left: 8px; padding-right: 8px; }
  .layout-top-nav .navbar-brand { font-size: 15px; margin-right: 8px !important; padding: 0; white-space: nowrap; }
  .layout-top-nav .navbar-brand .material-icons { font-size: 18px; margin-right: 4px !important; }
  .layout-top-nav .layout-top-collapse,
  .layout-top-nav .layout-top-collapse > div,
  .layout-top-nav .navbar-nav,
  .layout-top-nav .top-nav-right { flex-wrap: nowrap !important; }
  .layout-top-nav .navbar-nav { gap: 4px !important; }
  .layout-top-nav .btn { font-size: 12px !important; padding: 2px 7px !important; line-height: 1.4; white-space: nowrap; }
  .layout-top-nav .nav-item.mx-1, .layout-top-nav .btn.mx-1 { margin-left: 0 !important; margin-right: 0 !important; }
  .layout-top-nav .btn .material-icons { font-size: 15px; }
  .layout-top-nav .top-nav-right { gap: 4px; }
  .layout-top-nav .top-nav-right > * { margin-right: 0 !important; }
  .layout-top-nav .top-nav-date { font-size: 13px !important; margin-right: 4px !important; }
  .layout-top-nav .top-nav-print { margin-right: 8px !important; }
  .layout-top-nav .top-nav-print .form-select { font-size: 12px; padding: 1px 22px 1px 6px; width: 82px !important; }
  .layout-top-nav .top-nav-label { font-size: 12px !important; }
}
`;

export default Layout;