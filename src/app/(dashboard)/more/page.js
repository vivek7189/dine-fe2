'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  FaRobot,
  FaPhoneAlt,
  FaWhatsapp,
  FaBuilding,
  FaHotel,
  FaBook,
  FaGoogle,
  FaDoorOpen,
  FaParking,
  FaCalendarCheck,
  FaCalendarAlt,
  FaCashRegister,
  FaShareAlt,
  FaCommentDots,
  FaClock,
  FaChartPie,
  FaPrint,
  FaUsers,
  FaTag,
  FaCut,
  FaGift,
  FaHistory,
  FaSearch,
  FaTimes,
  FaHandshake,
  FaTools,
  FaLightbulb,
  FaUserClock,
  FaUtensils,
  FaBullhorn,
  FaStore,
  FaTv,
} from 'react-icons/fa';
import { getCachedCalendarAccess } from '../../../lib/calendar';
import { getEffectivePageAccess, accessValueOn } from '../../../lib/pageAccessConfig';
import apiClient from '../../../lib/api';

const features = [
  {
    id: 'announcements',
    name: 'Announcements',
    description: 'Notices from the owner and managers to the team',
    icon: FaBullhorn,
    gradient: 'linear-gradient(135deg, #2563eb, #3b82f6)',
    href: '/announcements',
  },
  {
    id: 'my-pay',
    name: 'My Pay',
    description: 'Your payslips, advances, bonuses and appraisals',
    icon: FaCashRegister,
    gradient: 'linear-gradient(135deg, #059669, #10b981)',
    href: '/my-pay',
  },
  {
    id: 'my-meetings',
    name: 'My Meetings',
    description: 'Meetings you are invited to, minutes to read, your goals & targets',
    icon: FaHandshake,
    gradient: 'linear-gradient(135deg, #4f46e5, #6366f1)',
    href: '/my-meetings',
  },
  {
    // Staff ticked "Staff Meetings" (owner / managers use Books → Meetings)
    id: 'meetings',
    name: 'Staff Meetings',
    description: 'Plan meetings, agenda, minutes and reminders for the team',
    icon: FaHandshake,
    gradient: 'linear-gradient(135deg, #4338ca, #6366f1)',
    href: '/meetings',
  },
  {
    id: 'my-shifts',
    name: 'My Shifts & Leave',
    description: 'Your shifts, swaps and open shifts, apply for leave, your availability',
    icon: FaUserClock,
    gradient: 'linear-gradient(135deg, #0891b2, #06b6d4)',
    href: '/my-shifts',
  },
  {
    id: 'repairs',
    name: 'Repair works',
    description: 'Report something broken and see when it is fixed',
    icon: FaTools,
    gradient: 'linear-gradient(135deg, #b45309, #d97706)',
    href: '/staff-requests?kind=repair',
  },
  {
    id: 'suggestions',
    name: 'Suggestions & feedback',
    description: 'Share an idea or a problem with the owner — with or without your name',
    icon: FaLightbulb,
    gradient: 'linear-gradient(135deg, #ca8a04, #eab308)',
    href: '/staff-requests?kind=suggestion',
  },
  {
    id: 'dish-ideas',
    name: 'New dishes (R&D)',
    description: 'Chefs propose new menu items — cost, price and photos — for the owner to try',
    icon: FaUtensils,
    gradient: 'linear-gradient(135deg, #be123c, #e11d48)',
    href: '/staff-requests?kind=idea',
  },
  {
    id: 'marketing',
    name: 'Marketing tasks',
    description: 'Promotions, offers, recruitment, events and decorations — given to the team, with progress photos',
    icon: FaBullhorn,
    gradient: 'linear-gradient(135deg, #7c3aed, #a855f7)',
    href: '/staff-requests?kind=task',
  },
  {
    id: 'calendar',
    name: 'Event Calendar',
    description: 'Festivals, public holidays and your own events — plan for busy days',
    icon: FaCalendarCheck,
    gradient: 'linear-gradient(135deg, #6366f1, #818cf8)',
    href: '/calendar',
  },
  {
    id: 'shifts',
    name: 'Shifts',
    description: 'Staff shift scheduling and management',
    icon: FaCalendarAlt,
    gradient: 'linear-gradient(135deg, #f97316, #fb923c)',
    href: '/shifts',
  },
  {
    id: 'register',
    name: 'Register',
    description: 'Cash register management and daily summaries',
    icon: FaCashRegister,
    gradient: 'linear-gradient(135deg, #16a34a, #22c55e)',
    href: '/register',
  },
  {
    id: 'shifts-cash',
    name: 'Shifts & Cash',
    description: 'Per-staff shift tracking, cash drawer management, and reports',
    icon: FaCashRegister,
    gradient: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
    href: '/shifts-cash',
  },
  {
    id: 'dineai',
    name: 'DineAI Studio',
    description: 'AI-powered restaurant insights, menu suggestions, and smart analytics',
    icon: FaRobot,
    gradient: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
    href: '/dineai',
  },
  {
    id: 'phone-agent',
    name: 'Phone Agent',
    description: 'AI phone assistant that takes orders and answers customer calls',
    icon: FaPhoneAlt,
    gradient: 'linear-gradient(135deg, #059669, #10b981)',
    href: '/phone-agent',
  },
  {
    id: 'whatsapp-ordering',
    name: 'WhatsApp Ordering',
    description: 'Accept orders directly through WhatsApp with automated responses',
    icon: FaWhatsapp,
    gradient: 'linear-gradient(135deg, #25D366, #128C7E)',
    href: '/whatsapp-ordering',
  },
  {
    id: 'social-media',
    name: 'Social Media',
    description: 'Schedule and publish posts on Instagram, Twitter, LinkedIn, and more',
    icon: FaShareAlt,
    gradient: 'linear-gradient(135deg, #ec4899, #f97316)',
    href: '/social-media',
  },
  {
    id: 'hotel-pms',
    name: 'Hotel Suite',
    description: 'New front-desk PMS — reservations, folios, rate plans, night audit & more',
    icon: FaHotel,
    gradient: 'linear-gradient(135deg, #ef4444, #dc2626)',
    href: '/hotel/pms/home',
  },
  {
    id: 'hotel',
    name: 'Hotel PMS (legacy)',
    description: 'Original hotel property management with rooms, check-in/out, and billing',
    icon: FaBuilding,
    gradient: 'linear-gradient(135deg, #6366f1, #4f46e5)',
    href: '/hotel',
  },
  {
    id: 'google-reviews',
    name: 'Google Reviews',
    description: 'Monitor, reply to, and collect Google Reviews from customers',
    icon: FaGoogle,
    gradient: 'linear-gradient(135deg, #ea4335, #fbbc05)',
    href: '/admin?tab=google-reviews',
  },
  {
    id: 'screens',
    name: 'TV Screens',
    description: 'Menu board, kitchen display or token display on any TV — scan a code, nothing to type on the TV',
    icon: FaTv,
    gradient: 'linear-gradient(135deg, #ea580c, #f59e0b)',
    href: '/screens',
  },
  {
    id: 'spaces',
    name: 'Spaces',
    description: 'Manage private dining rooms, event halls, and reservable areas',
    icon: FaDoorOpen,
    gradient: 'linear-gradient(135deg, #0d9488, #14b8a6)',
    href: '/spaces',
  },
  {
    id: 'parking',
    name: 'Parking',
    description: 'Vehicle parking management with tickets and QR scanning',
    icon: FaParking,
    gradient: 'linear-gradient(135deg, #0369a1, #0ea5e9)',
    href: '/parking',
  },
  {
    id: 'bookings',
    name: 'Bookings & Catering',
    description: 'Advance orders, catering, and venue/hall booking management',
    icon: FaCalendarCheck,
    gradient: 'linear-gradient(135deg, #ef4444, #f97316)',
    href: '/bookings',
  },
  {
    id: 'feedback',
    name: 'Feedback',
    description: 'Collect and manage customer feedback and suggestions',
    icon: FaCommentDots,
    gradient: 'linear-gradient(135deg, #f59e0b, #fbbf24)',
    href: '/feedback',
  },
  {
    id: 'hourly-report',
    name: 'Hourly Sales Report',
    description: 'Analyze sales by hour — breakfast, lunch, dinner patterns across outlets',
    icon: FaClock,
    gradient: 'linear-gradient(135deg, #2563eb, #6366f1)',
    href: '/hourly-report',
  },
  {
    id: 'menu-engineering',
    name: 'Product Cost & Margin',
    description: 'Sales vs recipe cost (COGS), margin & margin% per item — Stars, Plow Horses, Puzzles, Dogs',
    icon: FaChartPie,
    gradient: 'linear-gradient(135deg, #8b5cf6, #6366f1)',
    href: '/menu-engineering',
  },
  {
    id: 'recipe-cost-sheet',
    name: 'Recipe Cost Sheet',
    description: 'Export every recipe with its ingredients and cost (Excel / CSV) — cost per serving',
    icon: FaBook,
    gradient: 'linear-gradient(135deg, #059669, #10b981)',
    href: '/inventory?tab=recipes',
  },
  {
    id: 'reprint-log',
    name: 'Reprint Check Log',
    description: 'Audit trail for bill reprints — track who reprinted and when',
    icon: FaPrint,
    gradient: 'linear-gradient(135deg, #f97316, #ef4444)',
    href: '/reprint-log',
  },
  {
    id: 'food-court',
    name: 'Food Court',
    description: 'Run stalls under one central billing counter — stall-wise sales, commission and payouts, and a login for each stall owner',
    icon: FaStore,
    gradient: 'linear-gradient(135deg, #f59e0b, #ea580c)',
    href: '/food-court',
  },
  {
    id: 'staff-sales',
    name: 'Staff Sales Report',
    description: 'Per-staff revenue, order count, average ticket, and tips earned',
    icon: FaUsers,
    gradient: 'linear-gradient(135deg, #0ea5e9, #06b6d4)',
    href: '/staff-sales',
  },
  {
    id: 'promotion-report',
    name: 'Promotion Report',
    description: 'Track offer usage, discount amounts, and promotion effectiveness',
    icon: FaTag,
    gradient: 'linear-gradient(135deg, #ec4899, #f43f5e)',
    href: '/promotion-report',
  },
  {
    id: 'split-bills',
    name: 'Split Bills Report',
    description: 'Analyze split payment orders — methods, frequency, and patterns',
    icon: FaCut,
    gradient: 'linear-gradient(135deg, #14b8a6, #10b981)',
    href: '/split-bills',
  },
  {
    id: 'comp-report',
    name: 'Comp Report',
    description: 'Track complimentary orders — value, reasons, and approvals',
    icon: FaGift,
    gradient: 'linear-gradient(135deg, #ef4444, #ec4899)',
    href: '/comp-report',
  },
  {
    id: 'audit-trail',
    name: 'Audit Trail',
    description: 'Chronological log of order edits, cancellations, voids, and reprints',
    icon: FaHistory,
    gradient: 'linear-gradient(135deg, #475569, #1e293b)',
    href: '/audit-trail',
  },
];

// Staff's own cards (always shown to staff) …
const STAFF_SELF = new Set(['announcements', 'my-pay', 'my-meetings', 'my-shifts', 'calendar', 'repairs', 'suggestions', 'dish-ideas', 'marketing']);
// … and the access a staff member needs for each management card (reports → Analytics).
const STAFF_CARD_ACCESS = {
  shifts: ['admin', 'rota'], register: ['completeBill'], 'shifts-cash': ['shifts'], dineai: ['dineai', 'analytics'],
  'phone-agent': ['analytics'], 'whatsapp-ordering': ['analytics'], 'social-media': ['analytics'],
  'hotel-pms': ['hotel'], hotel: ['hotel'], 'google-reviews': ['admin'], spaces: ['admin'], screens: ['admin'], parking: ['parking'],
  bookings: ['bookings'], feedback: ['feedback', 'admin'], 'recipe-cost-sheet': ['inventory'],
  'hourly-report': ['analytics'], 'menu-engineering': ['analytics'], 'reprint-log': ['analytics'], 'staff-sales': ['analytics'], 'food-court': ['analytics'],
  'promotion-report': ['analytics'], 'split-bills': ['analytics'], 'comp-report': ['analytics'], 'audit-trail': ['analytics'],
  meetings: ['meetings'],
};

export default function MorePage() {
  const router = useRouter();
  const [isMobile, setIsMobile] = useState(false);
  const [notAllowedPages, setNotAllowedPages] = useState([]);
  const [search, setSearch] = useState('');
  const [openRequests, setOpenRequests] = useState({ repair: 0, suggestion: 0, idea: 0, task: 0 }); // managers: waiting per kind
  const [announcements, setAnnouncements] = useState({ enabled: false, unread: 0 }); // only where the restaurant has them on

  useEffect(() => {
    // Electron is always a desktop POS terminal — never use mobile layout
    if (typeof window !== 'undefined' && window.electronAPI) {
      setIsMobile(false);
      return;
    }
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Announcements card: only when the restaurant has them switched on; staff see how many are unread.
  useEffect(() => {
    try {
      const rid = localStorage.getItem('selectedRestaurantId');
      if (!rid) return;
      apiClient.getMyAnnouncements(rid).then(r => { if (r?.enabled) setAnnouncements({ enabled: true, unread: r.unread || 0 }); }).catch(() => {});
    } catch {}
  }, []);

  // Owner / admin / manager: how many repairs + suggestions are waiting (badge on those cards)
  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}');
      const role = String(u.role || '').toLowerCase();
      const rid = localStorage.getItem('selectedRestaurantId');
      // … and staff ticked "Repairs & staff requests"
      const ticked = accessValueOn((getEffectivePageAccess(u) || {}).staffRequests);
      if (!rid || (!['owner', 'admin', 'co-owner', 'manager'].includes(role) && !ticked)) return;
      apiClient.getStaffRequests(rid).then(r => { if (r?.open) setOpenRequests(r.open); }).catch(() => {});
    } catch {}
  }, []);

  useEffect(() => {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      if (user.notAllowedPages) {
        setNotAllowedPages(user.notAllowedPages);
      }
    } catch {}
  }, []);

  // My Pay: only when the person's role has it (restaurants with roles on)
  let myPayAllowed = false;
  try {
    const rp = JSON.parse(localStorage.getItem('navRolePermissions') || 'null');
    myPayAllowed = !!(rp && rp.rid === localStorage.getItem('selectedRestaurantId') && rp.permissions && rp.permissions['page.myPay'] === 'allow');
  } catch {}
  // Event Calendar: hide when the calendar API refused this person (cached by Sidebar / Home).
  let calendarDenied = false;
  try {
    const role = JSON.parse(localStorage.getItem('user') || '{}').role;
    calendarDenied = !['owner', 'admin', 'manager'].includes(role)
      && getCachedCalendarAccess(localStorage.getItem('selectedRestaurantId'))?.state === 'denied';
  } catch {}
  // Staff (any role but owner / admin / manager) get a short list (asked by MFC): their own things —
  // meetings, shifts & leave, event calendar, repairs, suggestions, My Pay when allowed — plus only the
  // management pages their access actually includes. Owner / admin / manager see everything as before.
  let staffView = false;
  let ownerView = false;   // owner / admin: no shifts of their own
  let pa = null;
  try {
    const u = JSON.parse(localStorage.getItem('user') || '{}');
    const r = String(u.role || '').toLowerCase();
    staffView = !!r && !['owner', 'admin', 'co-owner', 'manager'].includes(r);
    ownerView = ['owner', 'admin', 'co-owner'].includes(r);
    pa = getEffectivePageAccess(u);
    if (!ownerView && pa && accessValueOn(pa.myPay)) myPayAllowed = true; // the My Pay tick in Staff access
  } catch {}
  const grants = (f) => (STAFF_CARD_ACCESS[f.id] || []).some(k => pa && accessValueOn(pa[k]));
  const allowedFeatures = features.filter(f => !notAllowedPages.includes(f.id)
    && (f.id !== 'announcements' || announcements.enabled)
    && (f.id !== 'my-pay' || myPayAllowed) && (f.id !== 'calendar' || !calendarDenied)
    && (f.id !== 'my-shifts' || !ownerView)
    && (f.id !== 'meetings' || staffView)
    && (!staffView || STAFF_SELF.has(f.id) || grants(f)));
  // Search: every typed word must appear in the card's name or description ("staff sales", "audit")
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visibleFeatures = words.length
    ? allowedFeatures.filter(f => {
        const text = `${f.name} ${f.description} ${f.id}`.toLowerCase();
        return words.every(w => text.includes(w));
      })
    : allowedFeatures;

  return (
    <div style={{
      minHeight: '100vh',
      background: '#f8fafc',
      padding: isMobile ? '24px 16px' : '32px 40px',
    }}>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(16px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .more-card {
          transition: all 0.2s ease;
          cursor: pointer;
        }
        .more-card:hover {
          transform: translateY(-4px);
          box-shadow: 0 12px 32px rgba(0,0,0,0.12) !important;
        }
      `}</style>

      {/* Header */}
      <div style={{
        marginBottom: '32px',
        animation: 'fadeInUp 0.4s ease',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: '16px',
      }}>
        <div>
        <h1 style={{
          fontSize: isMobile ? '24px' : '28px',
          fontWeight: '700',
          color: '#0f172a',
          margin: '0 0 8px 0',
        }}>
          Explore Features
        </h1>
        <p style={{
          fontSize: '15px',
          color: '#64748b',
          margin: 0,
        }}>
          Advanced tools and integrations for your restaurant
        </p>
        </div>
        <div style={{ position: 'relative', width: isMobile ? '100%' : '340px' }}>
          <FaSearch size={14} color="#94a3b8" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }}
            placeholder="Search features — audit, reprint, staff sales…"
            aria-label="Search features"
            autoFocus={!isMobile}
            style={{
              width: '100%',
              padding: '11px 38px 11px 38px',
              borderRadius: '12px',
              border: '1.5px solid #e2e8f0',
              background: 'white',
              fontSize: '14px',
              color: '#0f172a',
              outline: 'none',
              boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex' }}
            >
              <FaTimes size={13} color="#94a3b8" />
            </button>
          )}
        </div>
      </div>

      {visibleFeatures.length === 0 && (
        <div style={{ textAlign: 'center', padding: '48px 16px', color: '#64748b', fontSize: '14px' }}>
          No features match &ldquo;{search.trim()}&rdquo;.{' '}
          <button type="button" onClick={() => setSearch('')} style={{ background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', fontSize: '14px', padding: 0 }}>
            Show all
          </button>
        </div>
      )}

      {/* Cards Grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(300px, 1fr))',
        gap: '20px',
      }}>
        {visibleFeatures.map((feature, index) => {
          const Icon = feature.icon;
          const waiting = ({ repairs: openRequests.repair, suggestions: openRequests.suggestion, 'dish-ideas': openRequests.idea, marketing: openRequests.task })[feature.id] || 0;
          return (
            <div
              key={feature.id}
              className="more-card"
              onClick={() => router.push(feature.href)}
              style={{
                background: 'white',
                borderRadius: '16px',
                border: '1px solid #f1f5f9',
                boxShadow: '0 2px 12px rgba(0,0,0,0.04)',
                padding: '24px',
                animation: 'fadeInUp 0.4s ease',
                animationDelay: `${index * 0.05}s`,
                animationFillMode: 'both',
              }}
            >
              <div style={{
                width: '48px',
                height: '48px',
                borderRadius: '12px',
                background: feature.gradient,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}>
                <Icon size={22} color="white" />
              </div>
              <h3 style={{
                fontSize: '16px',
                fontWeight: '600',
                color: '#0f172a',
                margin: '0 0 6px 0',
              }}>
                {feature.name}
                {feature.id === 'announcements' && announcements.unread > 0 && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#2563eb', color: '#fff', verticalAlign: 'middle' }}>{announcements.unread} new</span>}
                {waiting > 0 && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#ef4444', color: '#fff', verticalAlign: 'middle' }}>{waiting} waiting</span>}
              </h3>
              <p style={{
                fontSize: '13px',
                color: '#64748b',
                margin: 0,
                lineHeight: '1.5',
              }}>
                {feature.description}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
