'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import TodaySpecialEditor from '../../../components/TodaySpecialEditor';
import TodaysPricesEditor from '../../../components/TodaysPricesEditor';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useLoading } from '../../../contexts/LoadingContext';
import ImageCarousel from '../../../components/ImageCarousel';
import ImageUpload from '../../../components/ImageUpload';
const BulkMenuUpload = dynamic(() => import('../../../components/BulkMenuUpload'), { ssr: false });
const BulkModifierGroupModal = dynamic(() => import('../../../components/BulkModifierGroupModal'), { ssr: false });
const QRCodeModal = dynamic(() => import('../../../components/QRCodeModal'), { ssr: false });
const BarcodeTab = dynamic(() => import('./components/BarcodeTab'), { ssr: false });
const HiddenItemsModal = dynamic(() => import('./components/HiddenItemsModal'), { ssr: false });
import apiClient from '../../../lib/api';
import ReportGroupPicker, { useReportGroups, setCategoryGroup, addReportGroup, groupOfCategory } from '../../../components/ReportGroupPicker';
import { useCurrency } from '../../../contexts/CurrencyContext';
import { t } from '../../../lib/i18n';
import { getDisplayImage } from '../../../utils/placeholderImages';
import { getCachedMenuData, setCachedMenuData, updateMenuItemInAllCaches } from '../../../utils/dashboardCache';
import { getCachedData, setCachedData } from '../../../lib/offlineDb';
import { queueOfflineOrder, generateIdempotencyKey } from '../../../lib/syncEngine';
import { getOfflineEngineEnabled } from '../../../hooks/useSyncEngine';
import { canPerform } from '../../../lib/permissions';
import { getEffectivePageAccess } from '../../../lib/pageAccessConfig';
import { isLocalServerMode } from '../../../lib/localServer';
import OfflineBanner from '../../../components/OfflineBanner';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import { DndContext, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, arrayMove, rectSortingStrategy, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import AvailabilityScheduleEditor from './components/AvailabilityScheduleEditor';
import { describeSchedule, itemAvailability } from '@/lib/menuSchedule';
import Link from 'next/link';


// Liquor categories (same idea as the server's utils/liquor.js) + "1 L" / "750 ml" bottle labels
const LIQUOR_CAT_RE = /(whisk|scotch|bourbon|vodka|gin|rum|tequil|brandy|cognac|liqu|spirit|wine|champagne|cask)/i;
const fmtBottleMl = (ml) => (Number(ml) >= 1000 && Number(ml) % 100 === 0 ? `${Number(ml) / 1000} L` : `${ml} ml`);
// Timings pill on menu cards: "🕐 12 PM–3 PM", red "Not available now · 12 PM–3 PM" while closed.
// Includes the category's timing (e.g. a Breakfast category 7–11 AM) — same rule the POS and backend use.
const timingForItem = (item, categories) => {
  if (!item) return null;
  const cats = Array.isArray(categories) ? categories : [];
  const cat = cats.find(c => c && (c.id === item.category || c.name === item.category));
  const sub = item.subCategory ? cats.find(c => c && (c.id === item.subCategory || c.name === item.subCategory)) : null;
  const own = describeSchedule(item.availabilitySchedule);
  const catWhen = describeSchedule(sub && sub.availabilitySchedule) || describeSchedule(cat && cat.availabilitySchedule);
  const when = own || catWhen;
  if (!when) return null;
  const a = itemAvailability(item, cats, new Date());
  return { open: a.available, when: a.available ? when : (a.when || when), fromCategory: !own };
};
const MenuTimingBadge = ({ item, categories }) => {
  const t = timingForItem(item, categories);
  if (!t) return null;
  return (
    <span title={`Can be ordered: ${t.when}${t.fromCategory ? ' (category timing)' : ''}`} style={{
      fontSize: '10px', fontWeight: '700', padding: '2px 6px', borderRadius: '4px',
      backgroundColor: t.open ? '#eef2ff' : '#fee2e2', color: t.open ? '#3730a3' : '#b91c1c',
      border: `1px solid ${t.open ? '#c7d2fe' : '#fca5a5'}`,
    }}>
      {t.open ? `🕐 ${t.when}` : `Not available now · ${t.when}`}
    </span>
  );
};
import { 
  FaPlus,
  FaEdit,
  FaTrash,
  FaUndo,
  FaEllipsisH,
  FaHeart,
  FaSearch, 
  FaSave, 
  FaImage,
  FaUtensils,
  FaFire,
  FaLeaf,
  FaDrumstickBite,
  FaTags,
  FaFilter,
  FaSpinner,
  FaExclamationTriangle,
  FaStar,
  FaClock,
  FaTh,
  FaList,
  FaEye,
  FaChevronDown,
  FaChevronUp,
  FaMinus,
  FaCheck,
  FaBars,
  FaSortAmountDown,
  FaCloudUploadAlt,
  FaTimes,
  FaQrcode,
  FaCamera,
  FaCheckCircle,
  FaFlask,
  FaBarcode,
  FaEyeSlash,
  FaFileExport,
  FaFileExcel,
  FaFileCsv,
  FaFilePdf
} from 'react-icons/fa';
import { isOrderTypeRule } from '../../../utils/orderTypePrices';
const RecipeFormBody = dynamic(() => import('../inventory/components/InventoryModals').then(m => ({ default: m.RecipeFormBody })), { ssr: false });

// Capitalize first character, keep rest as-is
const capitalizeFirst = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';

// dnd-kit sortable wrapper — flashcard-smooth transforms + lift on grab. Used for both the
// category tiles and the item rows in the Arrange modal. The parent SortableContext confines
// dragging to its own list, so an item can never be dropped into the categories zone (or vice
// versa) — each level/zone is a separate container.
function SortableCell({ id, children, dragging }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition: transition || 'transform 200ms cubic-bezier(0.2,0,0,1)',
    zIndex: isDragging ? 60 : 'auto',
    opacity: isDragging ? 0.96 : 1,
    boxShadow: isDragging ? '0 16px 34px rgba(15,23,42,0.28)' : undefined,
    scale: isDragging ? '1.03' : '1',
    cursor: isDragging ? 'grabbing' : 'grab',
    touchAction: 'none',
    userSelect: 'none',
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {children}
    </div>
  );
}

// Enhanced Category Dropdown Component with Management
const CategoryDropdown = ({ 
  label, 
  value, 
  onChange, 
  categories = [], 
  placeholder = "Select category",
  restaurantId,
  onCategoryAdded = null,
  onCategoryUpdated = null,
  onCategoryDeleted = null,
  onReorder = null, // (orderedCategoryNames[]) => persist new order + refresh (parent calls reorderMenu)
  className = ""
}) => {
  const [reordering, setReordering] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showEditForm, setShowEditForm] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [newCategory, setNewCategory] = useState({ name: '', emoji: '🍽️', description: '', parentId: '' });
  const reportGroups = useReportGroups(restaurantId); // [] unless the restaurant uses report groups
  const [newCategoryGroup, setNewCategoryGroup] = useState(''); // group id, or '__new__' with newGroupName
  const [newGroupName, setNewGroupName] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingCategory, setDeletingCategory] = useState(null);
  const [categoryNotice, setCategoryNotice] = useState(null); // { type: 'error'|'info', message: string }
  const dropdownRef = useRef(null);
  const dropdownContentRef = useRef(null);

  const selectedCategory = categories.find(cat => cat.id === value) || null;
  
  // Build hierarchical category list: top-level first, children indented below parent
  const topLevelCategories = categories.filter(c => !c.parentId);
  const childrenOf = (parentId) => categories.filter(c => c.parentId === parentId);

  // Move a category up/down AMONG ITS SIBLINGS (same parent), then persist the full order.
  // Builds the complete desired order (top-levels in order, each followed by its children,
  // recursively) and hands the category NAMES to the parent, which calls the reorder API + reloads.
  const moveCategory = async (category, dir) => {
    if (reordering || !onReorder) return;
    const pid = category.parentId || null;
    const siblings = categories.filter(c => (c.parentId || null) === pid);
    const idx = siblings.findIndex(c => c.id === category.id);
    const swap = idx + (dir === 'up' ? -1 : 1);
    if (idx < 0 || swap < 0 || swap >= siblings.length) return; // already at the edge
    const newSibs = [...siblings];
    [newSibs[idx], newSibs[swap]] = [newSibs[swap], newSibs[idx]];
    const groupFor = (parentId) => ((parentId || null) === pid)
      ? newSibs
      : categories.filter(c => (c.parentId || null) === (parentId || null));
    const flat = [];
    const walk = (parentId) => { groupFor(parentId).forEach(c => { flat.push(c); walk(c.id); }); };
    walk(null);
    setReordering(true);
    try { await onReorder(flat.map(c => c.name)); }
    catch (e) { console.error('Category reorder failed:', e?.message); }
    finally { setReordering(false); }
  };
  // All descendants of a category — used to keep the parent picker acyclic
  // (a category can never be moved under one of its own descendants).
  const getDescendantIds = (rootId) => {
    const out = new Set();
    const walk = (pid, depth) => {
      if (depth > 12) return;
      childrenOf(pid).forEach(ch => { if (!out.has(ch.id)) { out.add(ch.id); walk(ch.id, depth + 1); } });
    };
    if (rootId) walk(rootId, 0);
    return out;
  };
  // Depth of a category (0 top-level, 1 child, 2 grandchild…) for indenting the
  // parent-picker options so nesting is visible.
  const depthOfCat = (cat) => {
    let d = 0, node = cat, guard = 0;
    while (node && node.parentId && guard < 12) {
      node = categories.find(c => c.id === node.parentId);
      if (node) d++;
      guard++;
    }
    return d;
  };
  // Options for a "parent category" picker, excluding the category being edited
  // and all of its descendants (cycle-safe), ordered as a visible hierarchy.
  const parentOptions = (excludeId) => {
    const blocked = excludeId ? new Set([excludeId, ...getDescendantIds(excludeId)]) : new Set();
    const ordered = [];
    const pushTree = (parent, depth) => {
      if (depth > 12) return;
      childrenOf(parent).forEach(ch => {
        if (!blocked.has(ch.id)) { ordered.push({ cat: ch, depth }); pushTree(ch.id, depth + 1); }
      });
    };
    topLevelCategories.forEach(top => {
      if (!blocked.has(top.id)) { ordered.push({ cat: top, depth: 0 }); pushTree(top.id, 1); }
    });
    return ordered;
  };
  const hierarchicalCategories = [];
  topLevelCategories.forEach(parent => {
    hierarchicalCategories.push(parent);
    childrenOf(parent.id).forEach(child => {
      hierarchicalCategories.push(child);
      // Support 3rd level
      childrenOf(child.id).forEach(grandchild => {
        hierarchicalCategories.push(grandchild);
      });
    });
  });
  // Add any orphan categories (parentId set but parent doesn't exist)
  categories.forEach(c => {
    if (c.parentId && !categories.find(p => p.id === c.parentId) && !hierarchicalCategories.includes(c)) {
      hierarchicalCategories.push(c);
    }
  });

  const filteredCategories = hierarchicalCategories.filter(category =>
    category.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Handle click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
    setIsOpen(false);
    setSearchTerm('');
        setShowAddForm(false);
        setShowEditForm(false);
        setEditingCategory(null);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const handleSelect = (category) => {
    onChange(category.id);
    setIsOpen(false);
    setSearchTerm('');
  };

  const handleAddNew = async () => {
    if (!navigator.onLine && !isLocalServerMode() && !(typeof window !== 'undefined' && window.electronAPI?.apiRequest)) { setCategoryNotice({ type: 'error', message: 'You are offline. Go online to make changes.' }); return; }
    if (!newCategory.name.trim()) return;

    try {
      setLoading(true);
      const response = await apiClient.createCategory(restaurantId, newCategory);
      if (onCategoryAdded) {
        onCategoryAdded(response.category);
      }
      if (newCategoryGroup) {
        const made = response?.category || { name: newCategory.name.trim() };
        try {
          if (newCategoryGroup === '__new__') { if (newGroupName.trim()) await addReportGroup(restaurantId, newGroupName, made); }
          else await setCategoryGroup(restaurantId, made, newCategoryGroup);
        }
        catch (gErr) { setCategoryNotice({ type: 'error', message: `Category added, but its report group was not saved: ${gErr?.message || 'error'}. Set it in the item window or Reports → Category Sales.` }); }
      }
      setNewCategoryGroup(''); setNewGroupName('');
      setNewCategory({ name: '', emoji: '🍽️', description: '', parentId: '' });
      setShowAddForm(false);
      setSearchTerm('');
    } catch (error) {
      console.error('Error creating category:', error);
      setCategoryNotice({ type: 'error', message: t('menu.failedCreateCategory', { error: error.message || 'Unknown error' }) });
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (category) => {
    setEditingCategory(category);
    setNewCategory({
      name: category.name,
      emoji: category.emoji || '🍽️',
      description: category.description || '',
      parentId: category.parentId || '',
      availabilitySchedule: category.availabilitySchedule || null,
    });
    setShowEditForm(true);
    // Scroll dropdown to top so edit form is visible
    setTimeout(() => {
      if (dropdownContentRef.current) dropdownContentRef.current.scrollTop = 0;
    }, 50);
  };

  const handleUpdate = async () => {
    if (!navigator.onLine && !isLocalServerMode() && !(typeof window !== 'undefined' && window.electronAPI?.apiRequest)) { setCategoryNotice({ type: 'error', message: 'You are offline. Go online to make changes.' }); return; }
    if (!editingCategory || !newCategory.name.trim()) return;

    try {
      setLoading(true);
      const response = await apiClient.updateCategory(restaurantId, editingCategory.id, newCategory);
      if (onCategoryUpdated) {
        onCategoryUpdated(response.category);
      }
      setNewCategory({ name: '', emoji: '🍽️', description: '', parentId: '' });
      setShowEditForm(false);
      setEditingCategory(null);
    } catch (error) {
      console.error('Error updating category:', error);
      setCategoryNotice({ type: 'error', message: t('menu.failedUpdateCategory', { error: error.message || 'Unknown error' }) });
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = (category) => {
    if (!navigator.onLine && !isLocalServerMode() && !(typeof window !== 'undefined' && window.electronAPI?.apiRequest)) { setCategoryNotice({ type: 'error', message: 'You are offline. Go online to make changes.' }); return; }
    setDeletingCategory(category);
  };

  const confirmDeleteCategory = async () => {
    if (!deletingCategory) return;
    try {
      setLoading(true);
      await apiClient.deleteCategory(restaurantId, deletingCategory.id);
      if (onCategoryDeleted) {
        onCategoryDeleted(deletingCategory.id);
      }
      if (value === deletingCategory.id) {
        onChange('');
      }
      setDeletingCategory(null);
    } catch (error) {
      console.error('Error deleting category:', error);
      setCategoryNotice({ type: 'error', message: t('menu.failedDeleteCategory', { error: error.message || 'Unknown error' }) });
      setDeletingCategory(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      {label && (
        <label className="block text-sm font-medium text-gray-700 mb-2">
          {label}
        </label>
      )}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-4 py-3 text-left bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 flex items-center justify-between transition-all duration-200 hover:border-gray-400"
      >
                 <span className={selectedCategory ? 'text-gray-900' : 'text-gray-500'}>
                   {selectedCategory ? capitalizeFirst(selectedCategory.name) : placeholder}
        </span>
        <FaChevronDown className={`text-gray-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} size={12} />
      </button>
      
      {isOpen && (
        <div ref={dropdownContentRef} className="absolute z-50 w-full min-w-[380px] mt-2 bg-white border border-gray-300 rounded-lg shadow-xl max-h-[30rem] overflow-auto">
          {/* Add New Category Form */}
          {showAddForm && (
            <div className="p-3 border-b border-gray-200 bg-blue-50">
              <div className="space-y-3">
                {newCategory.parentId && (
                  <div className="text-xs font-medium text-green-700 bg-green-100 rounded-md px-2 py-1.5 flex items-center gap-1">
                    ↳ Adding a sub-category under <span className="font-bold">{capitalizeFirst(categories.find(c => c.id === newCategory.parentId)?.name || '')}</span>
                  </div>
                )}
                <div>
                  <input
                    type="text"
                    value={newCategory.name}
                    onChange={(e) => setNewCategory({...newCategory, name: e.target.value})}
                    placeholder={t('menu.categoryName')}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-red-500"
                    autoFocus
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCategory.emoji}
                    onChange={(e) => setNewCategory({...newCategory, emoji: e.target.value})}
                    placeholder="🍽️"
                    className="w-16 px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    maxLength="2"
                  />
                  <input
                    type="text"
                    value={newCategory.description}
                    onChange={(e) => setNewCategory({...newCategory, description: e.target.value})}
                    placeholder={t('menu.descriptionOptional')}
                    className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Sub-category of <span className="font-normal text-gray-400">— pick a parent to nest it, or leave “top-level” for a main category</span>
                  </label>
                  <select
                    value={newCategory.parentId}
                    onChange={(e) => setNewCategory({...newCategory, parentId: e.target.value})}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">{t('menu.parentCategoryNone') || 'No parent (top-level)'}</option>
                    {parentOptions(null).map(({ cat, depth }) => (
                      <option key={cat.id} value={cat.id}>{`${'  '.repeat(depth)}${depth ? '› ' : ''}${cat.emoji || '🍽️'} ${cat.name}`}</option>
                    ))}
                  </select>
                </div>
                <AvailabilityScheduleEditor compact label="Category available only at certain times"
                  value={newCategory.availabilitySchedule || null}
                  onChange={(v) => setNewCategory({ ...newCategory, availabilitySchedule: v })} />
                {reportGroups.length > 0 && (
                  <div data-testid="new-category-report-group">
                    <label className="block text-xs font-semibold text-gray-600 mb-1">
                      Report group <span className="font-normal text-gray-400">— which total this category adds to in sales reports</span>
                    </label>
                    <select value={newCategoryGroup} onChange={(e) => setNewCategoryGroup(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500">
                      <option value="">Not in a group</option>
                      {reportGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                      {reportGroups.length < 12 && <option value="__new__">+ New group…</option>}
                    </select>
                    {newCategoryGroup === '__new__' && (
                      <input type="text" value={newGroupName} maxLength={40} onChange={(e) => setNewGroupName(e.target.value)}
                        placeholder="New group name, e.g. Desserts" data-testid="new-category-report-group-name"
                        className="mt-1 w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    )}
                  </div>
                )}
                  <div className="flex gap-2">
                <button
                      type="button"
                      onClick={handleAddNew}
                             disabled={loading || !newCategory.name.trim()}
                             className="px-3 py-1 text-xs bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                             {loading ? t('menu.adding') : t('menu.add')}
                </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddForm(false);
                      setNewCategory({ name: '', emoji: '🍽️', description: '', parentId: '' });
                      }}
                      className="px-3 py-1 text-xs bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400"
                    >
                      {t('menu.cancel')}
                    </button>
                </div>
                  </div>
                </div>
              )}

          {/* Edit Category Form */}
          {showEditForm && editingCategory && (
            <div className="p-3 border-b border-gray-200 bg-green-50">
              <div className="space-y-3">
                <div>
                  <input
                    type="text"
                    value={newCategory.name}
                    onChange={(e) => setNewCategory({...newCategory, name: e.target.value})}
                    placeholder={t('menu.categoryName')}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-red-500"
                    autoFocus
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCategory.emoji}
                    onChange={(e) => setNewCategory({...newCategory, emoji: e.target.value})}
                    placeholder="🍽️"
                    className="w-16 px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-green-500"
                    maxLength="2"
                  />
                  <input
                    type="text"
                    value={newCategory.description}
                    onChange={(e) => setNewCategory({...newCategory, description: e.target.value})}
                    placeholder={t('menu.descriptionOptional')}
                    className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-green-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Sub-category of <span className="font-normal text-gray-400">— pick a parent to nest it, or leave “top-level”</span>
                  </label>
                  <select
                    value={newCategory.parentId}
                    onChange={(e) => setNewCategory({...newCategory, parentId: e.target.value})}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-green-500"
                  >
                    <option value="">{t('menu.parentCategoryNone') || 'No parent (top-level)'}</option>
                    {parentOptions(editingCategory?.id).map(({ cat, depth }) => (
                      <option key={cat.id} value={cat.id}>{`${'  '.repeat(depth)}${depth ? '› ' : ''}${cat.emoji || '🍽️'} ${cat.name}`}</option>
                    ))}
                  </select>
                </div>
                <AvailabilityScheduleEditor compact label="Category available only at certain times"
                  value={newCategory.availabilitySchedule || null}
                  onChange={(v) => setNewCategory({ ...newCategory, availabilitySchedule: v })} />
                  <div className="flex gap-2">
                    <button
                             type="button"
                             onClick={handleUpdate}
                             disabled={loading || !newCategory.name.trim()}
                             className="px-3 py-1 text-xs bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                             {loading ? t('menu.updating') : t('menu.update')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                      setShowEditForm(false);
                      setEditingCategory(null);
                      setNewCategory({ name: '', emoji: '🍽️', description: '', parentId: '' });
                      }}
                      className="px-3 py-1 text-xs bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400"
                    >
                      {t('menu.cancel')}
                    </button>
                </div>
                  </div>
                </div>
              )}
          
          {/* Add New Button */}
          {!showAddForm && !showEditForm && (
            <div className="p-3 border-b border-gray-200">
                       <button
                         type="button"
                         onClick={() => setShowAddForm(true)}
                         className="w-full text-left text-sm text-red-600 hover:text-red-800 font-medium flex items-center gap-2"
                       >
                         {t('menu.addNewCategory')}
                       </button>
            </div>
          )}
          
          {/* Search Categories */}
          {!showAddForm && !showEditForm && hierarchicalCategories.length > 5 && (
            <div className="px-3 py-2 border-b border-gray-200">
              <div className="relative">
                <FaSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={11} />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t('menu.searchCategories') || 'Search categories...'}
                  className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-md focus:outline-none focus:ring-1 focus:ring-red-500 focus:border-red-500"
                  autoFocus
                />
              </div>
            </div>
          )}

          {/* Categories List */}
          <div className="max-h-48 overflow-y-auto">
            {filteredCategories.map((category) => {
              const depth = category.parentId ? (categories.find(c => c.id === category.parentId)?.parentId ? 2 : 1) : 0;
              return (
              <div key={category.id} className="flex items-center justify-between py-3 hover:bg-gray-50 group" style={{ paddingLeft: `${16 + depth * 16}px`, paddingRight: '16px' }}>
            <button
              type="button"
                           onClick={() => handleSelect(category)}
                           className="flex-1 text-left text-sm text-gray-900 hover:text-gray-700 flex items-center gap-2"
                         >
                           {depth > 0 && <span className="text-gray-400" style={{ fontSize: '10px' }}>{'└'}</span>}
                           <span>{capitalizeFirst(category.name)}</span>
                           {selectedCategory?.id === category.id && (
                             <FaCheck className="text-red-500 ml-auto" size={12} />
                )}
            </button>
                
                {/* Category Actions */}
                <div className="flex gap-1 items-center" style={{ flexShrink: 0 }}>
                  {onReorder && (() => {
                    const sibs = categories.filter(c => (c.parentId || null) === (category.parentId || null));
                    const sIdx = sibs.findIndex(c => c.id === category.id);
                    if (sibs.length < 2) return null; // nothing to reorder among a single sibling
                    return (
                      <>
                        <button type="button" disabled={reordering || sIdx <= 0} onClick={(e) => { e.stopPropagation(); moveCategory(category, 'up'); }} className="px-1 text-xs text-gray-400 hover:text-gray-700 disabled:opacity-30" title="Move up">▲</button>
                        <button type="button" disabled={reordering || sIdx >= sibs.length - 1} onClick={(e) => { e.stopPropagation(); moveCategory(category, 'down'); }} className="px-1 text-xs text-gray-400 hover:text-gray-700 disabled:opacity-30" title="Move down">▼</button>
                      </>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      // Quick-add a sub-category under this one (pre-fills parent)
                      setNewCategory({ name: '', emoji: '🍽️', description: '', parentId: category.id });
                      setShowEditForm(false);
                      setShowAddForm(true);
                    }}
                    className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-green-700 bg-green-50 hover:bg-green-100 rounded-md"
                    title={`Add a sub-category under ${category.name}`}
                  >
                    <FaPlus size={9} /> sub
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEdit(category);
                    }}
                    className="p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded"
                    title="Edit category name"
                  >
                    <FaEdit size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(category);
                    }}
                    className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded"
                    title="Delete category"
                  >
                    <FaTrash size={11} />
                  </button>
                </div>
              </div>
              );
            })}
            {filteredCategories.length === 0 && (
              <div className="px-4 py-3 text-sm text-gray-500 text-center">
                {t('menu.noCategoriesFound')}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Category Delete Confirmation Modal */}
      {deletingCategory && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => { if (!loading) setDeletingCategory(null); }}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 10002, padding: '16px',
            animation: 'fadeIn 0.15s ease-out',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'white', borderRadius: '12px',
              padding: '20px', maxWidth: '340px', width: '100%',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)',
              animation: 'slideInUp 0.15s ease-out',
            }}
          >
            <div style={{
              width: '40px', height: '40px', margin: '0 auto 12px',
              backgroundColor: '#fee2e2', borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <FaTrash size={16} color="#dc2626" />
            </div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#1f2937', textAlign: 'center', margin: '0 0 6px 0' }}>
              Delete Category
            </h3>
            <p style={{ fontSize: '13px', color: '#6b7280', textAlign: 'center', margin: '0 0 16px 0', lineHeight: 1.4 }}>
              {t('menu.deleteCategoryConfirm', { name: deletingCategory.name })}
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                onClick={() => setDeletingCategory(null)}
                disabled={loading}
                style={{
                  flex: 1, padding: '8px 12px', fontSize: '13px', fontWeight: 500,
                  backgroundColor: '#f3f4f6', color: '#374151',
                  border: 'none', borderRadius: '8px',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.5 : 1,
                }}
              >
                {t('menu.cancel')}
              </button>
              <button
                onClick={confirmDeleteCategory}
                disabled={loading}
                style={{
                  flex: 1, padding: '8px 12px', fontSize: '13px', fontWeight: 600,
                  backgroundColor: '#dc2626', color: 'white',
                  border: 'none', borderRadius: '8px',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.9 : 1,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                }}
              >
                {loading ? (
                  <>
                    <FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} />
                    {t('menu.deleting') || 'Deleting...'}
                  </>
                ) : t('menu.delete') || 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Category Notice Toast */}
      {categoryNotice && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => setCategoryNotice(null)}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.3)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 10003, padding: '16px',
            animation: 'fadeIn 0.15s ease-out',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'white', borderRadius: '12px',
              padding: '20px', maxWidth: '340px', width: '100%',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)',
              animation: 'slideInUp 0.15s ease-out',
            }}
          >
            <div style={{
              width: '40px', height: '40px', margin: '0 auto 12px',
              backgroundColor: categoryNotice.type === 'error' ? '#fee2e2' : '#dbeafe',
              borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <FaExclamationTriangle size={16} color={categoryNotice.type === 'error' ? '#dc2626' : '#2563eb'} />
            </div>
            <p style={{ fontSize: '13px', color: '#374151', textAlign: 'center', margin: '0 0 16px 0', lineHeight: 1.5 }}>
              {categoryNotice.message}
            </p>
            <button
              onClick={() => setCategoryNotice(null)}
              style={{
                width: '100%', padding: '8px 12px', fontSize: '13px', fontWeight: 600,
                backgroundColor: '#f3f4f6', color: '#374151',
                border: 'none', borderRadius: '8px', cursor: 'pointer',
              }}
            >
              OK
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

// Custom Dropdown Component
const CustomDropdown = ({ value, onChange, options, placeholder, style = {} }) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const selectedOption = options.find(opt => opt.value === value) || null;

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const isActive = value && value !== 'all';

  return (
    <div ref={dropdownRef} style={{ position: 'relative', ...style }}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        style={{
          padding: '7px 14px',
          border: isActive ? '1.5px solid #ef4444' : '1.5px solid transparent',
          borderRadius: '20px',
          fontSize: '13px',
          backgroundColor: isActive ? '#fef2f2' : '#f3f4f6',
          color: isActive ? '#dc2626' : '#6b7280',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
          outline: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontWeight: isActive ? '600' : '500',
          whiteSpace: 'nowrap'
        }}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = isActive ? '#fee2e2' : '#e5e7eb'; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = isActive ? '#fef2f2' : '#f3f4f6'; }}
      >
        {selectedOption ? selectedOption.label : placeholder}
        <FaChevronDown
          size={9}
          style={{
            transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.2s ease',
            color: isActive ? '#ef4444' : '#9ca3af',
            flexShrink: 0
          }}
        />
      </button>

      {isOpen && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          backgroundColor: '#ffffff',
          borderRadius: '14px',
          boxShadow: '0 12px 40px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(0,0,0,0.04)',
          zIndex: 10002,
          marginTop: '8px',
          minWidth: '220px',
          padding: '6px',
          maxHeight: '320px',
          overflowY: 'auto',
          animation: 'fadeInUp 0.15s ease-out'
        }}>
          {options.map((option, idx) => {
            const isSelected = value === option.value;
            return (
              <button
                key={option.value}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  border: 'none',
                  backgroundColor: isSelected ? '#fef2f2' : 'transparent',
                  color: isSelected ? '#dc2626' : '#374151',
                  fontSize: '13px',
                  fontWeight: isSelected ? '600' : '450',
                  textAlign: 'left',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
                onMouseEnter={(e) => {
                  if (!isSelected) {
                    e.currentTarget.style.backgroundColor = '#f9fafb';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isSelected) {
                    e.currentTarget.style.backgroundColor = 'transparent';
                  }
                }}
              >
                <span>{option.label}</span>
                {isSelected && <FaCheck size={10} style={{ color: '#ef4444', flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

// Ultra Compact Menu Item Card Component
const MenuItemCardBase = ({ item, categoryMap, onEdit, onDelete, onToggleAvailability, onToggleFavorite, onToggleHideImage, onGenerateRecipe, generatingRecipeFor, hasRecipe, getCategoryEmoji, onItemClick, multiPricingEnabled, activePricingRules, formatCurrency: formatCurrencyProp, taxInclusiveGlobal, taxLabel = 'Tax', compact, scaleBarcodeFlag, scalePluDigits, globalHideImages = false }) => {
  const categoryList = categoryMap ? Array.from(categoryMap.values()) : [];
  const { formatCurrency: formatCurrencyHook } = useCurrency();
  const formatCurrency = formatCurrencyProp || formatCurrencyHook;
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef(null);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!showMoreMenu) return;
    const handler = (e) => { if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) setShowMoreMenu(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoreMenu]);

  // Stock & expiry computed values
  const isStockManaged = item.isStockManaged && typeof item.stockQuantity === 'number';
  const isLowStock = isStockManaged && item.stockQuantity > 0 && item.stockQuantity <= (item.lowStockThreshold || 5);
  const isOutOfStock = item.isAvailable === false || (isStockManaged && item.stockQuantity === 0);

  const getExpiryStatus = (expiryDate) => {
    if (!expiryDate) return null;
    const days = Math.ceil((new Date(expiryDate) - new Date()) / 86400000);
    if (days < 0) return 'expired';
    if (days <= 2) return 'expiring-soon';
    if (days <= 7) return 'expiring-week';
    return null;
  };
  const expiryStatus = getExpiryStatus(item.expiryDate);

  // ── Compact mobile card ──
  if (compact) {
    const placeholderUrl = getDisplayImage(item);
    return (
      <div
        onClick={() => onItemClick(item)}
        style={{
          backgroundColor: '#fff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          overflow: 'hidden',
          opacity: isOutOfStock ? 0.55 : 1,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Image */}
        {!(globalHideImages || item.hideImage) && (
        <div style={{ height: '90px', position: 'relative', overflow: 'hidden', background: '#f3f4f6' }}>
          {(item.images && item.images.length > 0) ? (
            <ImageCarousel images={item.images} itemName={item.name} maxHeight="90px" showControls={false} showDots={false} autoPlay={false} className="w-full h-full" />
          ) : placeholderUrl ? (
            <img src={placeholderUrl} alt={item.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={(e) => { e.target.style.display = 'none'; }} />
          ) : (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ fontSize: '28px' }}>{getCategoryEmoji(item.category)}</span>
            </div>
          )}
          {/* Veg/Non-Veg */}
          <div style={{
            position: 'absolute', top: '6px', left: '6px',
            width: '20px', height: '20px', borderRadius: '50%',
            border: `2px solid ${item.isVeg ? '#22c55e' : '#ef4444'}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            backgroundColor: '#fff', zIndex: 2
          }}>
            <div style={{ width: '7px', height: '7px', backgroundColor: item.isVeg ? '#22c55e' : '#ef4444', borderRadius: item.isVeg ? '1px' : '50%' }} />
          </div>
          {/* Out of stock */}
          {!item.isAvailable && (
            <div style={{
              position: 'absolute', top: '6px', right: '6px',
              background: 'rgba(220,38,38,0.9)', color: '#fff',
              padding: '2px 6px', borderRadius: '8px', fontSize: '9px', fontWeight: '700', zIndex: 2
            }}>
              {t('menu.outOfStock')}
            </div>
          )}
          {/* Favorite star */}
          {item.isFavorite && (
            <div style={{
              position: 'absolute', bottom: '6px', right: '6px',
              width: '20px', height: '20px', borderRadius: '50%',
              background: 'linear-gradient(135deg, #ef4444, #dc2626)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2
            }}>
              <FaStar size={9} color="#fff" />
            </div>
          )}
        </div>
        )}
        {/* Content */}
        <div style={{ padding: '8px 10px 10px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <h3 style={{
              fontSize: '13px', fontWeight: '600', color: '#1f2937', margin: 0,
              lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical', overflow: 'hidden'
            }}>
              {item.name}
            </h3>
            <span style={{
              display: 'inline-block', marginTop: '4px',
              fontSize: '10px', fontWeight: '500', color: '#9ca3af',
              maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
            }}>
              {(() => {
                const catName = capitalizeFirst(categoryMap.get(item.category)?.name || '');
                const subName = item.subCategory ? capitalizeFirst(categoryMap.get(item.subCategory)?.name || '') : '';
                return subName && subName !== catName ? `${catName} › ${subName}` : catName;
              })()}
            </span>
          </div>
          {timingForItem(item, categoryList) && <div style={{ marginTop: '5px' }}><MenuTimingBadge item={item} categories={categoryList} /></div>}
          {/* Price + actions */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '6px', paddingTop: '6px', borderTop: '1px solid #f3f4f6' }}>
            <span style={{ fontSize: '14px', fontWeight: '700', color: '#111' }}>
              {formatCurrency(item.price)}
            </span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {onToggleAvailability && (
                <button type="button" onClick={(e) => { e.stopPropagation(); onToggleAvailability(item.id, item.isAvailable); }}
                  style={{
                    padding: '5px', border: 'none', borderRadius: '6px', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: item.isAvailable ? 'linear-gradient(135deg, #f97316, #ea580c)' : 'linear-gradient(135deg, #22c55e, #16a34a)',
                    color: '#fff',
                  }}>
                  {item.isAvailable ? <FaMinus size={10} /> : <FaCheck size={10} />}
                </button>
              )}
              {onEdit && (
                <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(item); }}
                  style={{
                    padding: '5px', border: 'none', borderRadius: '6px', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'linear-gradient(135deg, #3b82f6, #2563eb)', color: '#fff',
                  }}>
                  <FaEdit size={10} />
                </button>
              )}
              <button type="button" onClick={(e) => { e.stopPropagation(); onItemClick(item); }}
                  title={t('menu.viewDetails')}
                  style={{
                    padding: '5px', border: 'none', borderRadius: '6px', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'linear-gradient(135deg, #6b7280, #4b5563)', color: '#fff',
                  }}>
                  <FaEye size={10} />
                </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        backgroundColor: '#ffffff',
        borderRadius: '16px',
        border: '1px solid #e5e7eb',
        boxShadow: '0 4px 6px rgba(0, 0, 0, 0.05)',
        overflow: 'hidden',
        transition: 'all 0.3s ease',
        opacity: isOutOfStock ? 0.5 : 1,
        position: 'relative',
        minHeight: '200px',
        cursor: 'pointer',
        background: 'linear-gradient(135deg, #ffffff 0%, #fafafa 100%)',
        display: 'flex',
        flexDirection: 'column'
      }}
      onClick={() => onItemClick(item)}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = 'translateY(-4px)';
        e.currentTarget.style.boxShadow = '0 12px 24px rgba(0, 0, 0, 0.15)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = 'translateY(0)';
        e.currentTarget.style.boxShadow = '0 4px 6px rgba(0, 0, 0, 0.05)';
      }}>
      
      {/* Image Section */}
      {!(globalHideImages || item.hideImage) && (
      <div style={{
        height: '104px',
        position: 'relative',
        overflow: 'hidden',
        background: 'linear-gradient(135deg, #f9fafb 0%, #f3f4f6 100%)'
      }}>
        {(item.images && item.images.length > 0) ? (
          <ImageCarousel
            images={item.images}
            itemName={item.name}
            maxHeight="120px"
            showControls={false}
            showDots={false}
            autoPlay={true}
            autoPlayInterval={4000}
            className="w-full h-full"
          />
        ) : (() => {
          const placeholderUrl = getDisplayImage(item);
          return placeholderUrl ? (
            <img
              src={placeholderUrl}
              alt={item.name}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover'
              }}
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          ) : (
            <div style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #f9fafb 0%, #f3f4f6 100%)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              {/* Category Icon */}
              <div style={{
                fontSize: '32px',
                color: 'rgba(75, 85, 99, 0.6)',
                zIndex: 2,
                position: 'relative'
              }}>
                {getCategoryEmoji(item.category)}
              </div>
            </div>
          );
        })()}

        {/* Overlay Gradient */}
        <div style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: '40px',
          background: 'linear-gradient(transparent, rgba(0, 0, 0, 0.1))',
          pointerEvents: 'none'
        }} />

        {/* Veg/Non-Veg Badge */}
        <div style={{
          position: 'absolute',
          top: '12px',
          left: '12px',
          width: '28px',
          height: '28px',
          borderRadius: '50%',
          border: `3px solid ${item.isVeg ? '#22c55e' : '#ef4444'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#ffffff',
          boxShadow: '0 4px 8px rgba(0, 0, 0, 0.15)',
          zIndex: 3
        }}>
          <div style={{
            width: '10px',
            height: '10px',
            backgroundColor: item.isVeg ? '#22c55e' : '#ef4444',
            borderRadius: item.isVeg ? '2px' : '50%'
          }} />
        </div>

        {/* Availability Badge */}
        {!item.isAvailable && (
          <div style={{
            position: 'absolute',
            top: '12px',
            right: '12px',
            background: 'rgba(220, 38, 38, 0.95)',
            color: 'white',
            padding: '6px 12px',
            borderRadius: '16px',
            fontSize: '11px',
            fontWeight: '700',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 2px 8px rgba(220, 38, 38, 0.3)',
            zIndex: 3
          }}>
            {t('menu.outOfStock')}
          </div>
        )}

        {/* Short Code Badge */}
        <div style={{
          position: 'absolute',
          bottom: item.soldByWeight && item.pluCode ? '36px' : '12px',
          right: '12px',
          background: 'rgba(239, 68, 68, 0.95)',
          color: 'white',
          padding: '6px 12px',
          borderRadius: '16px',
          fontSize: '11px',
          fontWeight: '700',
          backdropFilter: 'blur(10px)',
          boxShadow: '0 2px 8px rgba(239, 68, 68, 0.3)',
          zIndex: 3
        }}>
          {item.shortCode}
        </div>

        {/* Scale Barcode Badge (for sold-by-weight items) */}
        {item.soldByWeight && item.pluCode && (
          <div style={{
            position: 'absolute',
            bottom: '8px',
            right: '12px',
            background: 'rgba(30, 64, 175, 0.95)',
            color: 'white',
            padding: '4px 10px',
            borderRadius: '12px',
            fontSize: '10px',
            fontWeight: '700',
            fontFamily: 'monospace',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 2px 8px rgba(30, 64, 175, 0.3)',
            zIndex: 3,
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            letterSpacing: '0.5px'
          }}>
            <FaBarcode size={10} />
            {(() => { const pd = parseInt(scalePluDigits) === 5 ? 5 : 4; const dd = 10 - pd; return (scaleBarcodeFlag || '20') + item.pluCode.padStart(pd, '0') + 'X'.repeat(dd) + 'C'; })()}
          </div>
        )}
      </div>
      )}
      
      {/* Content Section */}
      <div style={{
        padding: '16px',
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between'
      }}>
        {/* Item Info */}
        <div style={{ flex: 1 }}>
          <h3 style={{
            fontSize: '16px',
            fontWeight: '600',
            color: '#1f2937',
            margin: 0,
            marginBottom: '8px',
            lineHeight: '1.3',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden'
          }}>
            {item.name}
          </h3>
          
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            marginBottom: '10px'
          }}>
            <span style={{
              backgroundColor: '#f3f4f6',
              color: '#6b7280',
              padding: '4px 8px',
              borderRadius: '10px',
              fontSize: '11px',
              fontWeight: '600'
            }}>
              {(() => {
                const catName = capitalizeFirst(categoryMap.get(item.category)?.name || '');
                const subName = item.subCategory ? capitalizeFirst(categoryMap.get(item.subCategory)?.name || '') : '';
                return (subName && subName !== catName ? `${catName} › ${subName}` : catName) || t('menu.mainCourse');
              })()}
            </span>
            {(item.taxInclusive === true || (taxInclusiveGlobal && item.taxInclusive !== false)) && (
              <span style={{
                backgroundColor: '#dbeafe',
                color: '#1e40af',
                padding: '4px 8px',
                borderRadius: '10px',
                fontSize: '10px',
                fontWeight: '600'
              }}>
                {taxLabel} incl.
              </span>
            )}
        </div>
        
          {item.description && (
            <p style={{
              fontSize: '13px',
              color: '#6b7280',
              margin: 0,
              lineHeight: '1.5',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden'
            }}>
              {item.description}
            </p>
          )}
        </div>
        
        {/* Type-specific info badges */}
        {(item.spiritCategory || item.abv || item.unit || item.weight || item.servingSize || item.bottleSize) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '8px' }}>
            {item.spiritCategory && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#fdf2f8', color: '#9d174d' }}>
                {item.spiritCategory}
              </span>
            )}
            {item.abv && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#fef3c7', color: '#92400e' }}>
                {item.abv}% ABV
              </span>
            )}
            {item.bottleSize && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#fce7f3', color: '#831843' }}>
                {item.bottleSize}
              </span>
            )}
            {item.weight && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#fef9ee', color: '#92400e' }}>
                {item.weight}
              </span>
            )}
            {item.unit && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#fef9ee', color: '#92400e' }}>
                {t('menu.per')} {item.unit}
              </span>
            )}
            {item.servingSize && (
              <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#eff6ff', color: '#1e40af' }}>
                {item.servingSize}
              </span>
            )}
          </div>
        )}

        {/* Stock & Expiry Badges */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
          <MenuTimingBadge item={item} categories={categoryList} />
          {isStockManaged && (
            <span style={{
              fontSize: '10px', fontWeight: '600',
              padding: '2px 6px', borderRadius: '4px',
              backgroundColor: item.stockQuantity === 0 ? '#fee2e2' : isLowStock ? '#fef3c7' : '#dcfce7',
              color: item.stockQuantity === 0 ? '#dc2626' : isLowStock ? '#92400e' : '#166534',
              border: `1px solid ${item.stockQuantity === 0 ? '#fca5a5' : isLowStock ? '#fde68a' : '#86efac'}`
            }}>
              {item.stockQuantity === 0 ? t('menu.outOfStockBadge') : isLowStock ? t('menu.lowStockBadge', { quantity: item.stockQuantity }) : t('menu.stockBadge', { quantity: item.stockQuantity, unit: item.stockUnit || 'pcs' })}
            </span>
          )}
          {expiryStatus && (
            <span style={{
              fontSize: '10px', fontWeight: '600',
              padding: '2px 6px', borderRadius: '4px',
              backgroundColor: expiryStatus === 'expired' ? '#fee2e2' : expiryStatus === 'expiring-soon' ? '#fef3c7' : '#fff7ed',
              color: expiryStatus === 'expired' ? '#dc2626' : expiryStatus === 'expiring-soon' ? '#92400e' : '#c2410c',
              border: `1px solid ${expiryStatus === 'expired' ? '#fca5a5' : expiryStatus === 'expiring-soon' ? '#fde68a' : '#fed7aa'}`
            }}>
              {expiryStatus === 'expired' ? t('menu.expiredBadge') : expiryStatus === 'expiring-soon' ? t('menu.expSoonBadge') : t('menu.exp7dBadge')}
            </span>
          )}
        </div>

        {/* Channel Pricing */}
        {multiPricingEnabled && activePricingRules?.length > 0 && item.pricingRules && Object.keys(item.pricingRules).length > 0 && (() => {
          const DINEIN_NAMES = ['dine-in', 'dine in', 'dinein'];
          const TAKEAWAY_NAMES = ['takeaway', 'take away', 'take-away'];
          const DELIVERY_NAMES = ['delivery'];
          const channelChips = activePricingRules
            .filter(rule => {
              const n = (rule.name || '').toLowerCase().trim();
              return DINEIN_NAMES.includes(n) || TAKEAWAY_NAMES.includes(n) || DELIVERY_NAMES.includes(n);
            })
            .filter(rule => typeof item.pricingRules[rule.id] === 'number')
            .map(rule => {
              const n = (rule.name || '').toLowerCase().trim();
              const icon = DINEIN_NAMES.includes(n) ? '🍽️' : TAKEAWAY_NAMES.includes(n) ? '🥡' : '🛵';
              return { icon, price: item.pricingRules[rule.id], id: rule.id };
            });
          if (channelChips.length === 0) return null;
          return (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
              {channelChips.map(chip => (
                <span key={chip.id} style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#f0fdf4', color: '#166534' }}>
                  {chip.icon} {formatCurrency(chip.price)}
                </span>
              ))}
            </div>
          );
        })()}

        {/* Price and Actions — stacked so all action buttons stay visible on
            narrower cards (price on top, buttons on a full-width wrapping row) */}
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          gap: '10px',
          marginTop: '12px',
          paddingTop: '12px',
          borderTop: '1px solid #f3f4f6'
        }}>
          <div style={{
            color: '#000000',
            fontSize: '15px',
            fontWeight: '700',
            padding: '0'
          }}>
            {formatCurrency(item.price)}
          </div>

          <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-start' }}>
          {/* Primary: Edit */}
          {onEdit && <button
              type="button"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); onEdit(item); }}
              style={{
                padding: '5px 8px', background: 'linear-gradient(135deg, #3b82f6, #2563eb)', color: 'white',
                border: 'none', borderRadius: '7px', cursor: 'pointer', transition: 'all 0.2s ease',
                display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 500,
                boxShadow: '0 1px 3px rgba(59, 130, 246, 0.2)'
              }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 3px 8px rgba(59, 130, 246, 0.3)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 3px rgba(59, 130, 246, 0.2)'; }}
              title={t('menu.edit')}
            >
              <FaEdit size={10} /> Edit
          </button>}

          {/* Primary: Availability */}
          {onToggleAvailability && <button
              type="button"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); onToggleAvailability(item.id, item.isAvailable); }}
              style={{
                padding: '5px 8px',
                background: item.isAvailable ? 'linear-gradient(135deg, #f97316, #ea580c)' : 'linear-gradient(135deg, #22c55e, #16a34a)',
                color: 'white', border: 'none', borderRadius: '7px', cursor: 'pointer', transition: 'all 0.2s ease',
                display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 500,
                boxShadow: item.isAvailable ? '0 1px 3px rgba(249, 115, 22, 0.2)' : '0 1px 3px rgba(34, 197, 94, 0.2)'
              }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
              title={item.isAvailable ? t('menu.markOutOfStock') : t('menu.markAvailable')}
            >
              {item.isAvailable ? <><FaMinus size={10} /> Hide</> : <><FaCheck size={10} /> Show</>}
          </button>}

          {/* Primary: View Details */}
          <button
              type="button"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); onItemClick(item); }}
              style={{
                padding: '5px 8px',
                background: 'linear-gradient(135deg, #6b7280, #4b5563)',
                color: 'white', border: 'none', borderRadius: '7px', cursor: 'pointer', transition: 'all 0.2s ease',
                display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 500,
                boxShadow: '0 1px 3px rgba(107, 114, 128, 0.2)'
              }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
              title={t('menu.viewDetails')}
            >
              <FaEye size={10} />
          </button>

          {/* More menu */}
          {(onToggleFavorite || onGenerateRecipe || onDelete) && (
            <div ref={moreMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); setShowMoreMenu(!showMoreMenu); }}
                style={{
                  padding: '5px 6px', background: '#f3f4f6', color: '#6b7280',
                  border: '1px solid #e5e7eb', borderRadius: '7px', cursor: 'pointer', transition: 'all 0.2s ease',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#e5e7eb'; e.currentTarget.style.color = '#374151'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = '#f3f4f6'; e.currentTarget.style.color = '#6b7280'; }}
                title="More actions"
              >
                <FaEllipsisH size={12} />
              </button>
              {showMoreMenu && (
                <div style={{
                  position: 'absolute', bottom: '100%', right: 0, marginBottom: '4px',
                  background: 'white', borderRadius: '10px', border: '1px solid #e5e7eb',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '4px', minWidth: '170px',
                  zIndex: 100, animation: 'fadeIn 0.1s ease-out',
                }}>
                  {/* View Details */}
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setShowMoreMenu(false); onItemClick(item); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                      padding: '8px 10px', border: 'none', background: 'none', borderRadius: '6px',
                      cursor: 'pointer', fontSize: '12px', color: '#374151', textAlign: 'left',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = '#f3f4f6'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
                  >
                    <FaEye size={11} style={{ color: '#6b7280', flexShrink: 0 }} /> {t('menu.viewDetails')}
                  </button>
                  {/* Hide/Show Image */}
                  {onToggleHideImage && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setShowMoreMenu(false); onToggleHideImage(item); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                        padding: '8px 10px', border: 'none', background: 'none', borderRadius: '6px',
                        cursor: 'pointer', fontSize: '12px', color: '#374151', textAlign: 'left',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#f3f4f6'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
                    >
                      {item.hideImage
                        ? <FaEye size={11} style={{ color: '#6b7280', flexShrink: 0 }} />
                        : <FaEyeSlash size={11} style={{ color: '#6b7280', flexShrink: 0 }} />}
                      {item.hideImage ? 'Show Image' : 'Hide Image'}
                    </button>
                  )}
                  {/* Favorite */}
                  {onToggleFavorite && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setShowMoreMenu(false); onToggleFavorite(item); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                        padding: '8px 10px', border: 'none', background: 'none', borderRadius: '6px',
                        cursor: 'pointer', fontSize: '12px', color: '#374151', textAlign: 'left',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#f3f4f6'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
                    >
                      <FaStar size={11} style={{ color: item.isFavorite ? '#f59e0b' : '#6b7280', flexShrink: 0 }} />
                      {item.isFavorite ? t('menu.removeFromFavorites') : t('menu.addToFavorites')}
                    </button>
                  )}
                  {/* Recipe */}
                  {onGenerateRecipe && (
                    <button
                      type="button"
                      // Recipes are made by the owner in Inventory → Link dishes (no AI): open it on this dish.
                      onClick={(e) => { e.stopPropagation(); setShowMoreMenu(false); window.location.href = `/inventory?tab=mapping&link=${encodeURIComponent(item.id)}`; }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                        padding: '8px 10px', border: 'none', background: 'none', borderRadius: '6px',
                        cursor: 'pointer', fontSize: '12px',
                        color: hasRecipe ? '#059669' : '#374151', textAlign: 'left',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#f3f4f6'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
                    >
                      {hasRecipe ? <FaCheckCircle size={11} style={{ flexShrink: 0 }} /> : <FaFlask size={11} style={{ color: '#6b7280', flexShrink: 0 }} />}
                      {hasRecipe ? 'Edit recipe' : 'Add recipe'}
                    </button>
                  )}
                  {/* Delete */}
                  {onDelete && (
                    <>
                      <div style={{ height: '1px', background: '#f3f4f6', margin: '2px 0' }} />
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setShowMoreMenu(false); onDelete(item.id); }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                          padding: '8px 10px', border: 'none', background: 'none', borderRadius: '6px',
                          cursor: 'pointer', fontSize: '12px', color: '#dc2626', textAlign: 'left',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = '#fef2f2'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
                      >
                        <FaTrash size={11} style={{ flexShrink: 0 }} /> {t('menu.delete')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
const MenuItemCard = React.memo(MenuItemCardBase);

// Helper function to get category-specific colors
const getCategoryColor = (category, opacity = 1) => {
  const colors = {
    'Pizza': `rgba(254, 226, 226, ${opacity})`,      // Light Red
    'Burgers': `rgba(255, 237, 213, ${opacity})`,   // Light Orange
    'Salads': `rgba(220, 252, 231, ${opacity})`,     // Light Green
    'Pasta': `rgba(243, 232, 255, ${opacity})`,     // Light Purple
    'Desserts': `rgba(252, 231, 243, ${opacity})`,  // Light Pink
    'appetizer': `rgba(219, 234, 254, ${opacity})`, // Light Blue
    'Tea': `rgba(254, 249, 195, ${opacity})`,       // Light Yellow
    'Samosa': `rgba(204, 251, 241, ${opacity})`,    // Light Teal
    'Main Course': `rgba(243, 244, 246, ${opacity})`, // Light Gray
    'default': `rgba(238, 242, 255, ${opacity})`    // Light Indigo
  };
  return colors[category] || colors['default'];
};

// List View Item Component
const ListViewItem = ({ item, categories, onEdit, onDelete, onToggleAvailability, onToggleFavorite, onToggleHideImage, getCategoryEmoji, onItemClick = () => {} }) => {
  const { formatCurrency } = useCurrency();

  // Stock & expiry computed values
  const isStockManaged = item.isStockManaged && typeof item.stockQuantity === 'number';
  const isLowStock = isStockManaged && item.stockQuantity > 0 && item.stockQuantity <= (item.lowStockThreshold || 5);
  const isOutOfStock = item.isAvailable === false || (isStockManaged && item.stockQuantity === 0);

  const getExpiryStatus = (expiryDate) => {
    if (!expiryDate) return null;
    const days = Math.ceil((new Date(expiryDate) - new Date()) / 86400000);
    if (days < 0) return 'expired';
    if (days <= 2) return 'expiring-soon';
    if (days <= 7) return 'expiring-week';
    return null;
  };
  const expiryStatus = getExpiryStatus(item.expiryDate);

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      padding: '12px',
      borderBottom: '1px solid #e5e7eb',
      backgroundColor: item.isAvailable ? '#ffffff' : '#f9fafb',
      opacity: isOutOfStock ? 0.5 : 1,
      transition: 'all 0.2s ease'
    }}>
      {/* Top Row - Icon, Name, Price */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        marginBottom: '8px'
      }}>
      {/* Icon */}
        <div style={{
          width: '40px',
          height: '40px',
          borderRadius: '8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '18px',
          backgroundColor: item.isVeg ? '#dcfce7' : '#fef2f2'
        }}>
        {getCategoryEmoji(item.category)}
      </div>
      
      {/* Veg indicator */}
        <div style={{
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          border: `2px solid ${item.isVeg ? '#22c55e' : '#ef4444'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <div style={{
            width: '8px',
            height: '8px',
            backgroundColor: item.isVeg ? '#22c55e' : '#ef4444',
            borderRadius: item.isVeg ? '2px' : '50%'
          }}></div>
      </div>
      
      {/* Content */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            marginBottom: '2px',
            flexWrap: 'wrap'
          }}>
            <h4 style={{
              fontSize: '14px',
              fontWeight: '600',
              color: '#1f2937',
              margin: 0,
              textDecoration: item.isAvailable ? 'none' : 'line-through'
            }}>
            {item.name}
          </h4>
            <span style={{
              backgroundColor: '#374151',
              color: 'white',
              padding: '2px 6px',
              borderRadius: '4px',
              fontSize: '10px',
              fontWeight: 'bold'
            }}>
            {item.shortCode}
          </span>
          {!item.isAvailable && (
              <span style={{
                backgroundColor: '#ef4444',
                color: 'white',
                padding: '2px 6px',
                borderRadius: '4px',
                fontSize: '10px',
                fontWeight: 'bold'
              }}>
              {t('menu.out')}
            </span>
          )}
        </div>
          <p style={{
            fontSize: '12px',
            color: '#6b7280',
            margin: 0,
            lineHeight: '1.4'
          }}>
          {item.description || t('menu.defaultDescription')}
        </p>
      </div>
      
      {/* Price */}
        <div style={{
          fontSize: '16px',
          fontWeight: 'bold',
          color: '#ef4444',
          minWidth: 'fit-content'
        }}>
        {formatCurrency(item.price)}
        </div>
      </div>

      {/* Stock, Expiry & Timing Badges */}
      {(isStockManaged || expiryStatus || timingForItem(item, categories)) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px', paddingLeft: '68px' }}>
          <MenuTimingBadge item={item} categories={categories} />
          {isStockManaged && (
            <span style={{
              fontSize: '9px', fontWeight: '600',
              padding: '1px 5px', borderRadius: '4px',
              backgroundColor: item.stockQuantity === 0 ? '#fee2e2' : isLowStock ? '#fef3c7' : '#dcfce7',
              color: item.stockQuantity === 0 ? '#dc2626' : isLowStock ? '#92400e' : '#166534',
              border: `1px solid ${item.stockQuantity === 0 ? '#fca5a5' : isLowStock ? '#fde68a' : '#86efac'}`
            }}>
              {item.stockQuantity === 0 ? t('menu.outOfStockBadge') : isLowStock ? t('menu.lowStockBadge', { quantity: item.stockQuantity }) : t('menu.stockBadge', { quantity: item.stockQuantity, unit: item.stockUnit || 'pcs' })}
            </span>
          )}
          {expiryStatus && (
            <span style={{
              fontSize: '9px', fontWeight: '600',
              padding: '1px 5px', borderRadius: '4px',
              backgroundColor: expiryStatus === 'expired' ? '#fee2e2' : expiryStatus === 'expiring-soon' ? '#fef3c7' : '#fff7ed',
              color: expiryStatus === 'expired' ? '#dc2626' : expiryStatus === 'expiring-soon' ? '#92400e' : '#c2410c',
              border: `1px solid ${expiryStatus === 'expired' ? '#fca5a5' : expiryStatus === 'expiring-soon' ? '#fde68a' : '#fed7aa'}`
            }}>
              {expiryStatus === 'expired' ? t('menu.expiredBadge') : expiryStatus === 'expiring-soon' ? t('menu.expSoonBadge') : t('menu.exp7dBadge')}
            </span>
          )}
        </div>
      )}

      {/* Bottom Row - Actions */}
      <div style={{
        display: 'flex',
        gap: '6px',
        justifyContent: 'flex-end'
      }}>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onToggleFavorite(item);
            }}
            style={{
              padding: '6px',
              backgroundColor: item.isFavorite ? '#ef4444' : '#6b7280',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
            title={item.isFavorite ? t('menu.removeFromFavorites') : t('menu.addToFavorites')}
          >
            <FaHeart size={12} fill={item.isFavorite ? 'white' : 'none'} />
          </button>
        )}
        {onEdit && <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onEdit(item);
          }}
          style={{
            padding: '6px',
            backgroundColor: '#3b82f6',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={t('menu.edit')}
        >
          <FaEdit size={10} />
        </button>}
        {onToggleAvailability && <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onToggleAvailability(item.id, item.isAvailable);
          }}
          style={{
            padding: '6px',
            backgroundColor: item.isAvailable ? '#f97316' : '#22c55e',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={item.isAvailable ? t('menu.markOutOfStock') : t('menu.markAvailable')}
        >
          {item.isAvailable ? <FaMinus size={10} /> : <FaCheck size={10} />}
        </button>}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onItemClick(item);
          }}
          style={{
            padding: '6px',
            backgroundColor: '#6b7280',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={t('menu.viewDetails')}
        >
          <FaEye size={10} />
        </button>
        {onDelete && <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onDelete(item.id);
          }}
          style={{
            padding: '6px',
            backgroundColor: '#ef4444',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={t('menu.delete')}
        >
          <FaTrash size={10} />
        </button>}
      </div>
    </div>
  );
};

// Item Detail Modal Component
const ItemDetailModal = ({ item, categoryMap, isOpen, onClose, onEdit, onDelete, onToggleAvailability, getCategoryEmoji, multiPricingEnabled, activePricingRules, formatCurrency: formatCurrencyProp, recipe, globalHideImages = false }) => {
  const { formatCurrency: formatCurrencyHook } = useCurrency();
  const formatCurrency = formatCurrencyProp || formatCurrencyHook;
  if (!isOpen || !item) return null;
  if (typeof document === 'undefined') return null;
  const category = categoryMap.get(item.category);

  return createPortal(
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          zIndex: 10002,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'center',
          padding: '20px',
          overflowY: 'auto',
          animation: 'fadeIn 0.2s ease-out'
        }}
        onClick={onClose}
      >
        <div
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '20px',
            maxWidth: '520px',
            width: '100%',
            marginTop: '20px',
            marginBottom: '20px',
            boxShadow: '0 20px 60px rgba(0, 0, 0, 0.2)',
            position: 'relative',
            animation: 'slideInUp 0.3s ease-out'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div style={{
            padding: '24px 24px 16px 24px',
            borderBottom: '1px solid #e5e7eb',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ fontSize: '24px' }}>
                {getCategoryEmoji(item.category)}
              </div>
              <div>
                <h2 style={{
                  fontSize: '20px',
                  fontWeight: '700',
                  color: '#1f2937',
                  margin: 0,
                  marginBottom: '4px'
                }}>
                  {item.name}
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{
                    width: '16px',
                    height: '16px',
                    borderRadius: '50%',
                    border: `2px solid ${item.isVeg ? '#22c55e' : '#ef4444'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#ffffff'
                  }}>
                    <div style={{
                      width: '6px',
                      height: '6px',
                      backgroundColor: item.isVeg ? '#22c55e' : '#ef4444',
                      borderRadius: item.isVeg ? '1px' : '50%'
                    }} />
                  </div>
                  <span style={{
                    fontSize: '14px',
                    color: '#6b7280',
                    fontWeight: '500'
                  }}>
                    {item.isVeg ? t('menu.vegLabel') : t('menu.nonVegLabel')}
                  </span>
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              style={{
                background: 'none',
                border: 'none',
                fontSize: '24px',
                color: '#9ca3af',
                cursor: 'pointer',
                padding: '4px',
                borderRadius: '6px',
                transition: 'all 0.2s ease'
              }}
              onMouseEnter={(e) => {
                e.target.style.backgroundColor = '#f3f4f6';
                e.target.style.color = '#374151';
              }}
              onMouseLeave={(e) => {
                e.target.style.backgroundColor = 'transparent';
                e.target.style.color = '#9ca3af';
              }}
            >
              ×
            </button>
          </div>

          {/* Content */}
          <div style={{ padding: '24px' }}>
            {/* Price */}
            <div style={{
              backgroundColor: '#f9fafb',
              padding: '16px',
              borderRadius: '12px',
              marginBottom: '20px',
              textAlign: 'center'
            }}>
              <div style={{
                fontSize: '32px',
                fontWeight: '800',
                color: '#ef4444',
                marginBottom: '4px'
              }}>
                {formatCurrency(item.price)}
              </div>
              <div style={{
                fontSize: '14px',
                color: '#6b7280',
                fontWeight: '500'
              }}>
                {t('menu.pricePerServing')}
              </div>
            </div>

            {/* Images */}
            {!(globalHideImages || item.hideImage) && (item.images && item.images.length > 0) && (
              <div style={{ marginBottom: '20px' }}>
                <h3 style={{
                  fontSize: '16px',
                  fontWeight: '600',
                  color: '#1f2937',
                  margin: 0,
                  marginBottom: '12px'
                }}>
                  {t('menu.images')}
                </h3>
                <ImageCarousel
                  images={item.images}
                  itemName={item.name}
                  maxHeight="200px"
                  className="w-full"
                />
              </div>
            )}

            {/* Description */}
            <div style={{ marginBottom: '20px' }}>
              <h3 style={{
                fontSize: '16px',
                fontWeight: '600',
                color: '#1f2937',
                margin: 0,
                marginBottom: '8px'
              }}>
                {t('menu.description')}
              </h3>
              <p style={{
                fontSize: '14px',
                color: '#6b7280',
                lineHeight: '1.6',
                margin: 0
              }}>
                {item.description || t('menu.defaultDescriptionFull')}
              </p>
            </div>

            {/* Details */}
            <div style={{ marginBottom: '20px' }}>
              <h3 style={{
                fontSize: '16px',
                fontWeight: '600',
                color: '#1f2937',
                margin: 0,
                marginBottom: '12px'
              }}>
                {t('menu.details')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.category')}</span>
                  <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>
                    {category?.name || t('menu.mainCourse')}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.shortCode')}</span>
                  <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>
                    {item.shortCode}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.status')}</span>
                  <span style={{
                    fontSize: '14px',
                    fontWeight: '500',
                    color: item.isAvailable ? '#22c55e' : '#ef4444',
                    backgroundColor: item.isAvailable ? '#dcfce7' : '#fef2f2',
                    padding: '2px 8px',
                    borderRadius: '6px'
                  }}>
                    {item.isAvailable ? t('menu.available') : t('menu.outOfStock')}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Channel Prices */}
          {multiPricingEnabled && activePricingRules?.length > 0 && item.pricingRules && Object.keys(item.pricingRules).length > 0 && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.channelPrices')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {activePricingRules.map(rule => {
                  const price = item.pricingRules[rule.id];
                  if (typeof price !== 'number') return null;
                  const n = (rule.name || '').toLowerCase().trim();
                  const isDineIn = ['dine-in', 'dine in', 'dinein'].includes(n);
                  const isTakeaway = ['takeaway', 'take away', 'take-away'].includes(n);
                  const isDelivery = n === 'delivery';
                  const icon = isDineIn ? '🍽️' : isTakeaway ? '🥡' : isDelivery ? '🛵' : '📍';
                  return (
                    <div key={rule.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '14px', color: '#6b7280' }}>{icon} {rule.name}</span>
                      <span style={{ fontSize: '14px', fontWeight: '600', color: '#166534' }}>
                        {formatCurrency(price)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bar Details */}
          {(item.spiritCategory || item.abv || item.bottleSize || item.servingUnit || item.ingredients) && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.barDetails')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {item.spiritCategory && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.spiritCategory')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.spiritCategory}</span>
                  </div>
                )}
                {item.abv && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.abv')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.abv}%</span>
                  </div>
                )}
                {item.bottleSize && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.bottleSize')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.bottleSize}</span>
                  </div>
                )}
                {item.servingUnit && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.servingUnit')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.servingUnit}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bakery Details */}
          {(item.unit || item.weight || item.shelfLife || item.mfgDate || item.expiryDate) && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.bakeryDetails')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {item.unit && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.unit')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.unit}</span>
                  </div>
                )}
                {item.weight && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.weight')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.weight}</span>
                  </div>
                )}
                {item.shelfLife && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.shelfLife')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.shelfLife} days</span>
                  </div>
                )}
                {item.mfgDate && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.mfgDate')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{new Date(item.mfgDate).toLocaleDateString()}</span>
                  </div>
                )}
                {item.expiryDate && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.expiryDate')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{new Date(item.expiryDate).toLocaleDateString()}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Ice Cream Details */}
          {(item.servingSize || item.scoopOptions) && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.iceCreamDetails')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {item.servingSize && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.servingSize')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.servingSize}</span>
                  </div>
                )}
                {item.scoopOptions && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#6b7280' }}>{t('menu.maxScoops')}</span>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f2937' }}>{item.scoopOptions}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Variants */}
          {item.variants && item.variants.length > 0 && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.variantsCount', { count: item.variants.length })}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {item.variants.map((v, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', backgroundColor: '#f9fafb', borderRadius: '6px' }}>
                    <span style={{ fontSize: '14px', color: '#374151', fontWeight: '500' }}>{v.name}</span>
                    <span style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937' }}>{formatCurrency(v.price)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Customizations */}
          {item.customizations && item.customizations.length > 0 && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', margin: 0, marginBottom: '12px' }}>
                {t('menu.customizationsCount', { count: item.customizations.length })}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {item.customizations.map((c, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', backgroundColor: '#f9fafb', borderRadius: '6px' }}>
                    <span style={{ fontSize: '14px', color: '#374151', fontWeight: '500' }}>{c.name}</span>
                    {c.price > 0 && <span style={{ fontSize: '14px', fontWeight: '600', color: '#16a34a' }}>+{formatCurrency(c.price)}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recipe Section */}
          {recipe && (
            <div style={{ padding: '0 24px', marginBottom: '20px' }}>
              <div style={{
                padding: '16px', borderRadius: '12px',
                background: 'linear-gradient(135deg, #f0fdf4, #ecfdf5)',
                border: '1px solid #bbf7d0'
              }}>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#059669', margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FaFlask size={14} /> {t('menu.recipeLinked')}
                </h3>
                {/* Recipe meta */}
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  {recipe.servings && (
                    <span style={{ fontSize: '12px', color: '#374151', backgroundColor: 'white', padding: '3px 8px', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                      {t('menu.servings', { count: recipe.servings })}
                    </span>
                  )}
                  {recipe.prepTime > 0 && (
                    <span style={{ fontSize: '12px', color: '#374151', backgroundColor: 'white', padding: '3px 8px', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                      {t('menu.prepTime', { time: recipe.prepTime })}
                    </span>
                  )}
                  {recipe.cookTime > 0 && (
                    <span style={{ fontSize: '12px', color: '#374151', backgroundColor: 'white', padding: '3px 8px', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                      {t('menu.cookTime', { time: recipe.cookTime })}
                    </span>
                  )}
                </div>
                {/* Ingredients */}
                {recipe.ingredients && recipe.ingredients.length > 0 && (
                  <div style={{ marginBottom: '10px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#6b7280', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {t('menu.ingredientsCount', { count: recipe.ingredients.length })}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      {recipe.ingredients.map((ing, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', padding: '4px 8px', backgroundColor: 'white', borderRadius: '6px' }}>
                          <span style={{ color: '#374151' }}>{ing.inventoryItemName || ing.itemName || ing.name}</span>
                          <span style={{ color: '#6b7280', fontWeight: 600, whiteSpace: 'nowrap' }}>{ing.quantity} {ing.unit}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* Instructions summary */}
                {recipe.instructions && recipe.instructions.length > 0 && (
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#6b7280', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {t('menu.stepsCount', { count: recipe.instructions.length })}
                    </div>
                    <div style={{ fontSize: '12px', color: '#374151', lineHeight: 1.5 }}>
                      {recipe.instructions.slice(0, 3).map((step, i) => (
                        <div key={i} style={{ display: 'flex', gap: '6px', marginBottom: '2px' }}>
                          <span style={{ color: '#059669', fontWeight: 700, minWidth: '16px' }}>{i + 1}.</span>
                          <span>{step}</span>
                        </div>
                      ))}
                      {recipe.instructions.length > 3 && (
                        <div style={{ color: '#9ca3af', fontSize: '11px', marginTop: '2px' }}>
                          {t('menu.moreSteps', { count: recipe.instructions.length - 3 })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Actions */}
          {(onEdit || onToggleAvailability || onDelete) && <div style={{
            padding: '16px 24px 24px 24px',
            borderTop: '1px solid #e5e7eb',
            display: 'flex',
            gap: '12px'
          }}>
            {onEdit && <button
              onClick={() => {
                onEdit(item);
                onClose();
              }}
              style={{
                flex: 1,
                padding: '12px 16px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '600',
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
              }}
              onMouseEnter={(e) => {
                e.target.style.transform = 'translateY(-1px)';
                e.target.style.boxShadow = '0 4px 8px rgba(239, 68, 68, 0.3)';
              }}
              onMouseLeave={(e) => {
                e.target.style.transform = 'translateY(0)';
                e.target.style.boxShadow = '0 2px 4px rgba(239, 68, 68, 0.2)';
              }}
            >
              <FaEdit size={12} />
              {t('menu.editItem')}
            </button>}
            {onToggleAvailability && <button
              onClick={() => {
                onToggleAvailability(item.id, item.isAvailable);
                onClose();
              }}
              style={{
                padding: '12px 16px',
                background: item.isAvailable
                  ? 'linear-gradient(135deg, #f97316, #ea580c)'
                  : 'linear-gradient(135deg, #22c55e, #16a34a)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '600',
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                minWidth: '120px',
                boxShadow: item.isAvailable
                  ? '0 2px 4px rgba(249, 115, 22, 0.2)'
                  : '0 2px 4px rgba(34, 197, 94, 0.2)'
              }}
              onMouseEnter={(e) => {
                e.target.style.transform = 'translateY(-1px)';
                if (item.isAvailable) {
                  e.target.style.boxShadow = '0 4px 8px rgba(249, 115, 22, 0.3)';
                } else {
                  e.target.style.boxShadow = '0 4px 8px rgba(34, 197, 94, 0.3)';
                }
              }}
              onMouseLeave={(e) => {
                e.target.style.transform = 'translateY(0)';
                if (item.isAvailable) {
                  e.target.style.boxShadow = '0 2px 4px rgba(249, 115, 22, 0.2)';
                } else {
                  e.target.style.boxShadow = '0 2px 4px rgba(34, 197, 94, 0.2)';
                }
              }}
            >
              {item.isAvailable ? <FaMinus size={12} /> : <FaCheck size={12} />}
              {item.isAvailable ? t('menu.markOut') : t('menu.markAvailable')}
            </button>}
            {onDelete && <button
              onClick={() => {
                onDelete(item.id);
                onClose();
              }}
              style={{
                padding: '12px 16px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '600',
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                minWidth: '100px',
                boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
              }}
              onMouseEnter={(e) => {
                e.target.style.transform = 'translateY(-1px)';
                e.target.style.boxShadow = '0 4px 8px rgba(239, 68, 68, 0.3)';
              }}
              onMouseLeave={(e) => {
                e.target.style.transform = 'translateY(0)';
                e.target.style.boxShadow = '0 2px 4px rgba(239, 68, 68, 0.2)';
              }}
            >
              <FaTrash size={12} />
              {t('menu.delete')}
            </button>}
          </div>}
        </div>
      </div>, document.body
  );
};

const MenuManagement = () => {
  const { isLoading } = useLoading();
  const router = useRouter();
  const { formatCurrency, getCurrencySymbol } = useCurrency();
  const { isOnline } = useNetworkStatus();
  const [isMobile, setIsMobile] = useState(false);
  const [menuItems, setMenuItems] = useState([]);
  const [categories, setCategories] = useState([]); // Dynamic: from backend or from menu photo extraction
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedVegFilter, setSelectedVegFilter] = useState('all');
  const [selectedWeightFilter, setSelectedWeightFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [displaySearch, setDisplaySearch] = useState('');
  const searchDebounceRef = useRef(null);
  const [viewMode, setViewMode] = useState('grid');
  // iPhone-style "Arrange" mode for the category cards (drag to reorder → Done saves).
  const [arrangeMode, setArrangeMode] = useState(false);
  const [arrangeOrder, setArrangeOrder] = useState([]); // category folders in the edited order
  const [arrangeItemOrder, setArrangeItemOrder] = useState([]); // leaf items in the edited order
  const [savingArrange, setSavingArrange] = useState(false);
  const dragFolderId = useRef(null);
  // Small activation distance so a tap still selects/edits; drag only starts after a real move.
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 140, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [showBarcodeTab, setShowBarcodeTab] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  useEffect(() => {
    try { if (new URLSearchParams(window.location.search).get('upload') === '1') setShowBulkUpload(true); } catch { /* ignore */ }
  }, []);
  const [showBulkModifier, setShowBulkModifier] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const moreActionsRef = useRef(null);
  const [showQRCodeModal, setShowQRCodeModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [loading, setLoading] = useState(true); // Start as true to show loading on first load
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [hasInitialData, setHasInitialData] = useState(false); // Track if we have any data (cached or fresh)
  const [operationLoading, setOperationLoading] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [showItemModal, setShowItemModal] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [currentRestaurant, setCurrentRestaurant] = useState(null); // Will be loaded from user data
  const isBarMode = currentRestaurant?.businessType === 'bar';
  const isBakeryMode = currentRestaurant?.businessType === 'bakery';
  const reportGroups = useReportGroups(currentRestaurant?.id); // [] unless the restaurant uses report groups (menu export column)
  const isIceCreamMode = currentRestaurant?.businessType === 'ice_cream';

  // Business-type-aware labels
  const businessTypeConfig = {
    restaurant: { item: t('menu.item'), add: t('menu.addItem'), empty: t('menu.createRestaurantMenu'), emptyDesc: t('menu.addDishesDesc'), icon: '🍽️', label: t('menu.labelRestaurant'), accent: '#dc2626', accentLight: '#fef2f2', gradient: 'linear-gradient(135deg, #ef4444, #dc2626)' },
    bar: { item: t('menu.drink'), add: t('menu.addDrink'), empty: t('menu.startDrinksMenu'), emptyDesc: t('menu.addDrinksDesc'), icon: '🍸', label: t('menu.labelBar'), accent: '#1e293b', accentLight: '#f1f5f9', gradient: 'linear-gradient(135deg, #334155, #1e293b)' },
    bakery: { item: t('menu.item'), add: t('menu.addItem'), empty: t('menu.startBakeryMenu'), emptyDesc: t('menu.addBakeryDesc'), icon: '🧁', label: t('menu.labelBakery'), accent: '#d97706', accentLight: '#fffbeb', gradient: 'linear-gradient(135deg, #f59e0b, #d97706)' },
    ice_cream: { item: t('menu.flavor'), add: t('menu.addFlavor'), empty: t('menu.startIceCreamMenu'), emptyDesc: t('menu.addIceCreamDesc'), icon: '🍦', label: t('menu.labelIceCreamParlor'), accent: '#2563eb', accentLight: '#eff6ff', gradient: 'linear-gradient(135deg, #3b82f6, #2563eb)' },
    cafe: { item: t('menu.item'), add: t('menu.addItem'), empty: t('menu.startCafeMenu'), emptyDesc: t('menu.addCafeDesc'), icon: '☕', label: t('menu.labelCafe'), accent: '#059669', accentLight: '#ecfdf5', gradient: 'linear-gradient(135deg, #10b981, #059669)' },
    qsr: { item: t('menu.item'), add: t('menu.addItem'), empty: t('menu.startQsrMenu'), emptyDesc: t('menu.addQsrDesc'), icon: '🍔', label: t('menu.labelQuickService'), accent: '#ea580c', accentLight: '#fff7ed', gradient: 'linear-gradient(135deg, #f97316, #ea580c)' },
  };
  const btype = businessTypeConfig[currentRestaurant?.businessType] || businessTypeConfig.restaurant;
  const globalHideImages = currentRestaurant?.posSettings?.hideMenuImages === true;
  const taxLabel = currentRestaurant?.currencySettings?.taxLabel || 'Tax';
  // GST wording (HSN help) only for India; same rule as utils/taxEngine
  const isIndiaMarket = !currentRestaurant?.currencySettings || currentRestaurant.currencySettings.countryCode === 'IN' || currentRestaurant.currencySettings.currencyCode === 'INR';
  const [isClient, setIsClient] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState({});
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [showHiddenItems, setShowHiddenItems] = useState(false);
  const [bulkDeleteReason, setBulkDeleteReason] = useState('');
  const [deleteConfirmItem, setDeleteConfirmItem] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [showPhotoCapture, setShowPhotoCapture] = useState(false);
  const hasLoadedData = useRef(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoSuccess, setPhotoSuccess] = useState(false);
  const [generatingRecipeFor, setGeneratingRecipeFor] = useState(null); // menu item ID currently generating recipe
  // recipeConfirmItem removed — replaced by showMenuRecipeModal
  const [menuItemRecipes, setMenuItemRecipes] = useState({}); // menuItemId → recipe data
  const cameraInputRef = useRef(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);

  // Permission gating
  const menuUserData = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();
  const menuPageAccess = getEffectivePageAccess(menuUserData); // latest permissions, else login copy
  const canAddMenuItem = canPerform(menuUserData, menuPageAccess, 'menu', 'add', currentRestaurant?.posSettings?.waiterAppConfig);
  const canEditMenuItem = canPerform(menuUserData, menuPageAccess, 'menu', 'update', currentRestaurant?.posSettings?.waiterAppConfig);
  const canDeleteMenuItem = canPerform(menuUserData, menuPageAccess, 'menu', 'delete', currentRestaurant?.posSettings?.waiterAppConfig);
  const canMarkOutOfStock = canPerform(menuUserData, menuPageAccess, 'menu', 'markOutOfStock', currentRestaurant?.posSettings?.waiterAppConfig);
  const isOwnerOrAdmin = ['owner', 'admin'].includes(menuUserData.role);
  // Today's special on the QR menu — same roles the server allows (owner / admin / co-owner / manager)
  const canTodaySpecial = ['owner', 'admin', 'co-owner', 'manager'].includes(String(menuUserData.role || '').toLowerCase());
  const [showTodaySpecial, setShowTodaySpecial] = useState(false);
  const [showTodaysPrices, setShowTodaysPrices] = useState(false); // many prices / sold-out in one screen

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price: '',
    costPrice: '',
    category: '',
    subCategory: '',
    kraItemClassCode: '',
    kraTaxBand: '',
    isVeg: true,
    shortCode: '',
    image: '',
    images: [],
    tempImages: [],
    isAvailable: true,
    stockQuantity: null,
    isStockManaged: false,
    lowStockThreshold: 5,
    availabilitySchedule: null,
    stockUnit: 'pcs',
    soldByWeight: false,
    priceUnit: 'per_kg',
    pluCode: '',
    variants: [],
    customizations: [],
    modifierGroups: [],
    generateRecipe: false, // AI recipe generation is OPT-IN (default off); direct-sale items auto-link 1:1 without it
    // Bar-specific fields
    spiritCategory: '',
    ingredients: '',
    abv: '',
    servingUnit: '',
    bottleSize: '',
    // Bakery-specific fields
    unit: '',
    weight: '',
    shelfLife: '',
    mfgDate: '',
    expiryDate: '',
    // Ice cream-specific fields
    servingSize: '',
    scoopOptions: '',
    // Multi-tier pricing
    pricingRules: {},
    // Channel prices (always visible)
    dineInPrice: '',
    takeawayPrice: '',
    deliveryPrice: '',
    // Tax inclusive override (null = follow restaurant setting)
    taxInclusive: null,
    // HSN/SAC code (India GST invoice) — optional
    hsnCode: '',
    // Inventory direct deduction
    deductionQuantity: 1,
    // Public-menu merchandising (display-only): feature on the QR menu + a badge
    featured: false,
    badge: '',
    hideOnQr: false, // not on the QR / online menu (POS only)
    choiceTitle: '', // heading of the size picker ("How would you like your eggs?"); '' = "Choose a size"
    complimentary: false, // free dish (₹0) — FREE on the QR page, counted in the Comp report
  });
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [multiPricingEnabled, setMultiPricingEnabled] = useState(false);
  const [activePricingRules, setActivePricingRules] = useState([]);
  const [pricingRulesExpanded, setPricingRulesExpanded] = useState(true);
  const [stockTrackSuggestion, setStockTrackSuggestion] = useState(null);

  // AI Smart Detection: Suggest inventory tracking for packaged/countable items
  const detectDirectTrackableItem = useCallback((itemName) => {
    if (!itemName || itemName.length < 2) { setStockTrackSuggestion(null); return; }
    const name = itemName.toLowerCase().trim();
    const directTrackPatterns = [
      // Bottled items
      { pattern: /\b(water|soda|cola|pepsi|coke|sprite|fanta|mirinda|thumbs?\s*up|limca|maaza|frooti|appy|redbull|monster|beer|wine)\b/i, unit: 'bottle', label: 'Bottled item' },
      { pattern: /\b(bottle|can|tin|tetra\s*pack|pet)\b/i, unit: 'bottle', label: 'Packaged beverage' },
      // Packaged food
      { pattern: /\b(bread|bun|pav|roti|naan|paratha)\s*(packet|pack|loaf)?\b/i, unit: 'pcs', label: 'Packaged item' },
      { pattern: /\b(chips|lays|kurkure|biscuit|cookie|wafer|namkeen|snack)\b/i, unit: 'pcs', label: 'Packaged snack' },
      { pattern: /\b(cigarette|gutka|pan\s*masala|matchbox)\b/i, unit: 'pcs', label: 'Countable item' },
      { pattern: /\b(ice\s*cream|cone|cup|tub|scoop)\b/i, unit: 'pcs', label: 'Countable item' },
      // Eggs, fruits
      { pattern: /\b(egg|anda|boiled\s*egg)\b/i, unit: 'pcs', label: 'Countable item' },
      // Ready-made items
      { pattern: /\b(samosa|vada\s*pav|puff|sandwich|burger|wrap|roll|momo|dumpling)\b/i, unit: 'pcs', label: 'Prepared countable item' },
      // Desserts
      { pattern: /\b(gulab\s*jamun|rasgulla|laddu|ladoo|barfi|jalebi|cake\s*slice)\b/i, unit: 'pcs', label: 'Countable dessert' },
      // Retail items
      { pattern: /\b(packet|pack|pouch|sachet|box|carton|piece)\b/i, unit: 'pcs', label: 'Packaged item' },
      // Quantity indicators in name
      { pattern: /\b(\d+\s*(ml|ltr|l|gm|g|kg|pcs|pc))\b/i, unit: 'pcs', label: 'Sized item - track by piece' },
    ];

    for (const { pattern, unit, label } of directTrackPatterns) {
      if (pattern.test(name)) {
        setStockTrackSuggestion({ unit, label, itemName: itemName });
        return;
      }
    }
    setStockTrackSuggestion(null);
  }, []);

  // Name matching constants for channel rules
  const TAKEAWAY_NAMES = ['takeaway', 'take away', 'take-away'];
  const DELIVERY_NAMES = ['delivery'];
  const DINEIN_NAMES = ['dine-in', 'dine in', 'dinein'];

  // Resolve channel rule IDs from active pricing rules
  const findRuleByChannel = useCallback((channel) => {
    const names = channel === 'dineIn' ? DINEIN_NAMES : channel === 'takeaway' ? TAKEAWAY_NAMES : DELIVERY_NAMES;
    return activePricingRules.find(r => r.isActive && names.includes((r.name || '').toLowerCase().trim()));
  }, [activePricingRules]);

  // Mobile detection with client-side hydration safety
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Mobile detection for responsive layout
  useEffect(() => {
    // Electron is always a desktop POS terminal — never use mobile layout
    if (typeof window !== 'undefined' && window.electronAPI) {
      setIsMobile(false);
      return;
    }
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const isMobileEmbed = isMobile && typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__;

  // Close "More" dropdown on outside click
  useEffect(() => {
    if (!showMoreActions) return;
    const handler = (e) => {
      if (moreActionsRef.current && !moreActionsRef.current.contains(e.target)) {
        setShowMoreActions(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoreActions]);

  const loadMenuData = useCallback(async (restaurantId, useCache = true) => {
    try {
      console.log('Loading menu data for restaurant:', restaurantId);
      
      // Check for cached data first
      if (useCache) {
        const cachedData = getCachedMenuData(restaurantId);
        if (cachedData) {
          console.log('⚡ Loading cached menu data instantly...');
          if (cachedData.menuItems) {
            setMenuItems(cachedData.menuItems);
          }
          // Always set hasInitialData to true if we have cached data (even if empty, we know the state)
          setHasInitialData(true);
          if (cachedData.categories) setCategories(cachedData.categories);
          setLoading(false);
          
          // Show background loading
          setBackgroundLoading(true);
          window.dispatchEvent(new CustomEvent('menuBackgroundLoading', { detail: { loading: true } }));
        } else {
          // No cache, but don't show loading - just fetch silently
          setLoading(false);
        }
      } else {
        // Force refresh - don't show loading
        setLoading(false);
      }
      
      setError('');

      // Load menu items and categories in parallel
      const [menuResponse, categoriesResponse] = await Promise.all([
        apiClient.getMenu(restaurantId),
        apiClient.getCategories(restaurantId),
      ]);
      
      const freshMenuItems = menuResponse.menuItems || [];
      setMenuItems(freshMenuItems);
      // Always set hasInitialData to true once we've loaded data (even if empty, we know the state)
      setHasInitialData(true);

      // Use categories from backend only (dynamic). No hardcoded defaults – user adds or they come from menu photo extraction.
      const backendCategories = categoriesResponse.categories || [];
      const finalCategories = backendCategories.length > 0 ? backendCategories : [];
      setCategories(finalCategories);

      if (finalCategories.length > 0 && !formData.category) {
        setFormData(prev => ({ ...prev, category: finalCategories[0].id }));
      }

      // Cache the data (localStorage + IndexedDB)
      const dataToCache = {
        menuItems: freshMenuItems,
        categories: finalCategories
      };
      setCachedMenuData(restaurantId, dataToCache);
      setCachedData(`menu_${restaurantId}`, dataToCache).catch(() => {});
      console.log('✅ Menu data cached');

      // Load recipes for menu items (for recipe icon status)
      try {
        const recipesRes = await apiClient.getRecipes(restaurantId);
        const recipes = recipesRes.recipes || recipesRes || [];
        const recipeMap = {};
        recipes.forEach(r => {
          if (r.menuItemId) recipeMap[r.menuItemId] = r;
        });
        setMenuItemRecipes(recipeMap);
      } catch (e) {
        console.warn('Could not load recipes for menu items:', e);
      }

    } catch (error) {
      console.error('Error loading menu data:', error);
      // Try IndexedDB fallback before showing error
      if (menuItems.length === 0) {
        try {
          const idbData = await getCachedData(`menu_${restaurantId}`);
          if (idbData?.menuItems?.length > 0) {
            console.log('📦 Loaded menu from IndexedDB offline cache');
            setMenuItems(idbData.menuItems);
            if (idbData.categories) setCategories(idbData.categories);
            setHasInitialData(true);
            setError('');
          } else {
            setError(t('menu.failedLoadMenu'));
            setHasInitialData(false);
          }
        } catch {
          setError(t('menu.failedLoadMenu'));
          setHasInitialData(false);
        }
      }
    } finally {
      console.log('Setting loading to false');
      setLoading(false);
      setBackgroundLoading(false);
      window.dispatchEvent(new CustomEvent('menuBackgroundLoading', { detail: { loading: false } }));
      hasLoadedData.current = true;
    }
  }, [formData.category]);

  // Get current restaurant context
  useEffect(() => {
    const loadRestaurantContext = async () => {
      try {
        console.log('🏪 Menu: Loading restaurant context...');
        const userData = localStorage.getItem('user');
        if (!userData) {
          console.log('❌ Menu: No user data found, redirecting to login');
          if (isMobileEmbed) return;
          router.push('/login');
          return;
        }

        const user = JSON.parse(userData);
        console.log('👤 Menu: User role:', user.role);
        let restaurantId = null;
        let restaurant = null;

        // For staff members (not owners), use their assigned restaurant
        if (user.restaurantId && ['waiter', 'manager', 'employee', 'cashier'].includes(user.role)) {
          restaurantId = user.restaurantId;
          console.log('👨‍💼 Menu: Staff member - using assigned restaurant:', restaurantId);
          // Set restaurant object for staff
          restaurant = {
            id: user.restaurantId,
            name: user.restaurant?.name || 'Restaurant'
          };
          setCurrentRestaurant(restaurant);
        }
        // For owners or customers, get selected restaurant
        else {
          console.log('👑 Menu: Owner/Customer - fetching restaurants...');
          let restaurantsResponse;
          try {
            restaurantsResponse = await apiClient.getRestaurants();
          } catch (restErr) {
            // Offline fallback: use cached restaurant
            console.warn('🔌 Menu: Restaurants API failed, using cached:', restErr.message);
            const saved = localStorage.getItem('selectedRestaurant');
            restaurantsResponse = saved ? { restaurants: [JSON.parse(saved)] } : { restaurants: [] };
          }
          if (restaurantsResponse.restaurants && restaurantsResponse.restaurants.length > 0) {
            const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
            const defaultId = restaurantsResponse.defaultRestaurantId;
            const selectedRestaurant = restaurantsResponse.restaurants.find(r => r.id === savedRestaurantId) ||
                                      (defaultId ? restaurantsResponse.restaurants.find(r => r.id === defaultId) : null) ||
                                      restaurantsResponse.restaurants[0];
            restaurantId = selectedRestaurant.id;
            restaurant = selectedRestaurant;
            // Sync localStorage
            localStorage.setItem('selectedRestaurantId', restaurantId);
            localStorage.setItem('selectedRestaurant', JSON.stringify(selectedRestaurant));
            console.log('✅ Menu: Selected restaurant:', restaurantId);
            setCurrentRestaurant(selectedRestaurant);
          } else {
            console.warn('⚠️ Menu: No restaurants found');
          }
        }

        if (restaurantId && !hasLoadedData.current) {
          console.log('📋 Menu: Loading menu data for restaurant:', restaurantId);
          // Try to load cached data immediately
          const cachedData = getCachedMenuData(restaurantId);
          if (cachedData) {
            console.log('⚡ Menu: Loading cached menu data on mount...');
            if (cachedData.menuItems) {
              setMenuItems(cachedData.menuItems);
              setHasInitialData(true);
            }
            if (cachedData.categories) setCategories(cachedData.categories);
            setLoading(false);
          }
          await loadMenuData(restaurantId, true); // Use cache
        } else if (!restaurantId) {
          console.error('❌ Menu: No restaurant ID available');
          setError(t('menu.noRestaurantFound'));
          setLoading(false);
        }
      } catch (error) {
        console.error('❌ Menu: Error loading restaurant context:', error);
        setError(t('menu.failedLoadRestaurant', { error: error.message }));
        setLoading(false);
      }
    };

    loadRestaurantContext();
  }, [router]); // Removed loadMenuData dependency to prevent unnecessary reloads

  // Listen for restaurant changes from navigation
  useEffect(() => {
    const handleRestaurantChange = (event) => {
      console.log('🏪 Menu page: Restaurant changed, reloading data', event.detail);
      // Reset the loaded data flag to allow reloading
      hasLoadedData.current = false;
      
      // Reload restaurant context and menu data
      const loadRestaurantContext = async () => {
        try {
          const userData = localStorage.getItem('user');
          if (!userData) return;

          const user = JSON.parse(userData);
          let restaurantId = null;

          if (user.restaurantId && ['waiter', 'manager', 'employee', 'cashier'].includes(user.role)) {
            restaurantId = user.restaurantId;
            // Set restaurant object for staff
            const restaurant = {
              id: user.restaurantId,
              name: user.restaurant?.name || 'Restaurant'
            };
            setCurrentRestaurant(restaurant);
          } else if (user.role === 'owner' || user.role === 'admin') {
            const restaurantsResponse = await apiClient.getRestaurants();
            const restaurants = restaurantsResponse.restaurants || [];
            const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
            const selectedRestaurant = restaurants.find(r => r.id === savedRestaurantId) || restaurants[0];
            restaurantId = selectedRestaurant?.id;
            setCurrentRestaurant(selectedRestaurant);
          }

          if (restaurantId) {
            await loadMenuData(restaurantId, true); // Use cache
          }
        } catch (error) {
          console.error('Error reloading restaurant context:', error);
        }
      };

      loadRestaurantContext();
    };

    window.addEventListener('restaurantChanged', handleRestaurantChange);

    return () => {
      window.removeEventListener('restaurantChanged', handleRestaurantChange);
    };
  }, []); // Removed loadMenuData dependency

  // Refresh menu when inventory/stock changes on other pages
  useEffect(() => {
    const handleInventoryChanged = () => {
      if (currentRestaurant?.id) {
        loadMenuData(currentRestaurant.id, false); // Force fresh fetch
      }
    };
    window.addEventListener('inventoryChanged', handleInventoryChanged);
    return () => window.removeEventListener('inventoryChanged', handleInventoryChanged);
  }, [currentRestaurant?.id]);

  // Load multi-pricing rules when restaurant is set
  useEffect(() => {
    if (!currentRestaurant?.id) return;
    (async () => {
      try {
        const response = await apiClient.getPricingSettings(currentRestaurant.id);
        const mp = response?.settings?.multiPricing;
        if (mp?.enabled) {
          setMultiPricingEnabled(true);
          setActivePricingRules(mp.rules || []);
        } else {
          setMultiPricingEnabled(false);
          setActivePricingRules([]);
        }
      } catch { /* ignore — backward compatible */ }
    })();
  }, [currentRestaurant?.id]);

  // O(1) category lookup map
  const categoryMap = useMemo(() => {
    const map = new Map();
    categories.forEach(c => map.set(c.id, c));
    return map;
  }, [categories]);

  // Check if any item is sold by weight (to show/hide the weight filter)
  const hasWeightItems = useMemo(() => menuItems.some(item => item.soldByWeight), [menuItems]);

  const filteredItems = useMemo(() => {
    const lowerSearch = searchTerm.toLowerCase();
    return menuItems.filter(item => {
      const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory ||
        item.subCategory === selectedCategory ||
        categories.filter(c => c.parentId === selectedCategory).some(child => item.category === child.id);
      const matchesVegFilter = selectedVegFilter === 'all' ||
        (selectedVegFilter === 'veg' && item.isVeg) ||
        (selectedVegFilter === 'non-veg' && !item.isVeg);
      const matchesWeightFilter = selectedWeightFilter === 'all' ||
        (selectedWeightFilter === 'weight' && item.soldByWeight);
      const matchesSearch = !lowerSearch ||
                           item.name?.toLowerCase().includes(lowerSearch) ||
                           item.shortCode?.toLowerCase().includes(lowerSearch) ||
                           item.description?.toLowerCase().includes(lowerSearch);
      return matchesCategory && matchesVegFilter && matchesWeightFilter && matchesSearch;
    });
  }, [menuItems, selectedCategory, selectedVegFilter, selectedWeightFilter, searchTerm, categories]);

  // ─── Category drill-down (menu page) — ONLY when sub-categories exist ───────
  // Mirrors the POS dashboard: home shows category folders → click → sub-category
  // folders → items. Flat/single-level menus (no sub-categories) are untouched.
  const _idOf = (x) => String(x || '').toLowerCase();
  const menuHasSubcats = useMemo(() => categories.some(c => c.parentId), [categories]);
  const menuCatCount = useMemo(() => {
    const byId = new Map(categories.map(c => [_idOf(c.id), c]));
    const m = new Map();
    menuItems.forEach(it => {
      const leafId = _idOf(it.subCategory || it.category);
      let node = byId.get(leafId), g = 0;
      if (node) { while (node && g < 12) { const k = _idOf(node.id); m.set(k, (m.get(k) || 0) + 1); node = node.parentId ? byId.get(_idOf(node.parentId)) : null; g++; } }
      else if (leafId) m.set(leafId, (m.get(leafId) || 0) + 1);
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuItems, categories]);
  const menuFolders = useMemo(() => {
    if (searchTerm.trim() || selectedVegFilter !== 'all' || selectedWeightFilter !== 'all') return [];
    const mk = (c) => ({ id: _idOf(c.id), name: c.name, emoji: c.emoji, count: menuCatCount.get(_idOf(c.id)) || 0 });
    // Sort folders by the saved displayOrder (same key the dashboard + public page use) so the
    // reordered arrangement shows here identically — at every level (top categories + sub-categories).
    const ordVal = (c) => (typeof c.displayOrder === 'number') ? c.displayOrder : (typeof c.order === 'number' ? c.order : 9999);
    const list = (selectedCategory === 'all'
      ? categories.filter(c => !c.parentId)
      : categories.filter(c => _idOf(c.parentId) === _idOf(selectedCategory))
    ).slice().sort((a, b) => ordVal(a) - ordVal(b)).map(mk).filter(f => f.count > 0);
    // Flat (no sub-category) menus now get the SAME folder drill-down + Arrange — but only at the TOP
    // level and only when there are >=2 categories worth drilling into; otherwise keep the flat item
    // grid (a 0/1-category menu gains nothing from folders). Nested menus are unchanged (they always
    // showed folders at every level).
    if (!menuHasSubcats && (selectedCategory !== 'all' || list.length < 2)) return [];
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuHasSubcats, searchTerm, selectedVegFilter, selectedWeightFilter, selectedCategory, categories, menuCatCount]);
  // When folders are shown for a selected category, the grid shows only that
  // category's DIRECT items (its sub-category items live behind their folders).
  const menuDirectItems = useMemo(() => {
    if (!menuFolders.length) return filteredItems;
    const sel = _idOf(selectedCategory);
    // Top level with folders: show any items that belong to NO shown category (uncategorised or an
    // unknown/legacy category) as loose items beneath the folders — so a flat or partly-categorised
    // menu NEVER hides items behind the drill-down. Deeper levels keep showing that category's items.
    if (sel === 'all') {
      const known = new Set([...categories.map(c => _idOf(c.id)), ...categories.map(c => _idOf(c.name))]);
      return filteredItems.filter(it => { const leaf = _idOf(it.subCategory || it.category); return !leaf || !known.has(leaf); });
    }
    return filteredItems.filter(it => _idOf(it.subCategory || it.category) === sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuFolders, filteredItems, selectedCategory, categories]);
  const menuPath = useMemo(() => {
    if (selectedCategory === 'all') return [];
    const byId = new Map(categories.map(c => [_idOf(c.id), c]));
    const path = []; let node = byId.get(_idOf(selectedCategory)), g = 0;
    while (node && g < 12) { path.unshift(node); node = node.parentId ? byId.get(_idOf(node.parentId)) : null; g++; }
    return path;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategory, categories]);

  // ── Arrange mode (dnd-kit modal: drag category tiles + item rows to reorder → Done saves) ──
  const enterArrange = () => {
    // Only include entries that have a stable id — dnd-kit's useSortable requires a defined id,
    // so a stray item/folder without one would otherwise break the modal.
    setArrangeOrder([...menuFolders].filter(f => f && f.id != null));
    setArrangeItemOrder([...menuDirectItems].filter(it => it && it.id != null));
    setArrangeMode(true);
  };
  const cancelArrange = () => { setArrangeMode(false); setArrangeOrder([]); setArrangeItemOrder([]); };
  const onFolderDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    setArrangeOrder(prev => {
      const oldI = prev.findIndex(f => f.id === active.id);
      const newI = prev.findIndex(f => f.id === over.id);
      return (oldI < 0 || newI < 0) ? prev : arrayMove(prev, oldI, newI);
    });
  };
  const onItemDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    setArrangeItemOrder(prev => {
      const oldI = prev.findIndex(it => it.id === active.id);
      const newI = prev.findIndex(it => it.id === over.id);
      return (oldI < 0 || newI < 0) ? prev : arrayMove(prev, oldI, newI);
    });
  };
  const saveArrange = async () => {
    if (savingArrange) return;
    setSavingArrange(true);
    try {
      const id = currentRestaurant.id;
      const payload = {};
      // Categories: only send if this level's folder order actually changed.
      const foldersChanged = arrangeOrder.length > 1 && arrangeOrder.some((f, i) => menuFolders[i]?.id !== f.id);
      if (foldersChanged) payload.categoryOrder = arrangeOrder.map(f => f.name);
      // Items: only send if this level's item order changed. Rebuild the FULL items list with just
      // this level's items reordered IN PLACE (every other item keeps its exact position) so we
      // never disturb other categories' ordering.
      const itemsChanged = arrangeItemOrder.length > 1 && arrangeItemOrder.some((it, i) => menuDirectItems[i]?.id !== it.id);
      if (itemsChanged) {
        const levelIds = new Set(arrangeItemOrder.map(it => it.id));
        const queue = [...arrangeItemOrder];
        payload.itemOrder = menuItems.map(it => (levelIds.has(it.id) ? queue.shift() : it)).map(x => x.id);
      }
      if (payload.categoryOrder || payload.itemOrder) {
        await apiClient.reorderMenu(id, payload);
        await loadMenuData(id, false); // reload fresh so the new order sticks (caches already busted)
      }
      setArrangeMode(false); setArrangeOrder([]); setArrangeItemOrder([]);
    } catch (e) { console.error('Arrange save failed:', e); }
    finally { setSavingArrange(false); }
  };

  // Colourful category tile (same look as the POS dashboard drill-down)
  // Palette + emoji for a category tile (deterministic per name) — shared by the grid + Arrange modal.
  const folderPalette = (folder) => {
    const PAL = [
      { soft: '#fff7ed', ring: '#fed7aa', accent: '#ea580c' },
      { soft: '#fffbeb', ring: '#fde68a', accent: '#d97706' },
      { soft: '#f0fdf4', ring: '#bbf7d0', accent: '#16a34a' },
      { soft: '#f0fdfa', ring: '#99f6e4', accent: '#0d9488' },
      { soft: '#fef2f2', ring: '#fecaca', accent: '#dc2626' },
      { soft: '#fff1f2', ring: '#fecdd3', accent: '#e11d48' },
    ];
    let h = 0; const s = String(folder.name || folder.id || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return { c: PAL[h % PAL.length], emoji: (folder.emoji && folder.emoji !== '🍽️') ? folder.emoji : getCategoryEmoji(folder.name) };
  };
  // The inner visual of a category tile — reused by the grid tile AND the Arrange modal tile.
  const folderTileInner = (folder, c, emoji) => (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ width: '46px', height: '46px', borderRadius: '13px', background: '#ffffff', border: `1px solid ${c.ring}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px', boxShadow: '0 1px 3px rgba(15,23,42,0.06)' }}>{emoji}</div>
        <span style={{ fontSize: '12px', fontWeight: 800, color: c.accent, background: '#ffffff', border: `1px solid ${c.ring}`, padding: '3px 10px', borderRadius: '999px' }}>{folder.count}</span>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
        <div style={{ fontSize: '15px', fontWeight: 700, color: '#1f2937', lineHeight: 1.2, marginBottom: '4px' }}>{capitalizeFirst(folder.name)}</div>
        <div style={{ display: 'flex', alignItems: 'center', color: c.accent, fontSize: '12px', fontWeight: 600 }}>
          <span>{folder.count} {t('common.items')}</span>
          <span style={{ marginLeft: 'auto', fontSize: '16px', fontWeight: 800 }}>›</span>
        </div>
      </div>
    </>
  );
  const renderMenuFolder = (folder) => {
    const { c, emoji } = folderPalette(folder);
    return (
      <div key={`mfolder-${folder.id}`}
        onClick={() => setSelectedCategory(folder.id)}
        style={{ display: 'flex', flexDirection: 'column', gap: '12px', minHeight: '122px', padding: '16px', borderRadius: '16px', cursor: 'pointer', background: `linear-gradient(155deg, #ffffff 32%, ${c.soft} 100%)`, border: `1px solid ${c.ring}`, boxShadow: '0 1px 3px rgba(15,23,42,0.05)', transition: 'all 0.18s' }}
        onMouseEnter={(e) => { e.currentTarget.style.boxShadow = `0 10px 22px ${c.accent}22`; e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.borderColor = c.accent; }}
        onMouseLeave={(e) => { e.currentTarget.style.boxShadow = '0 1px 3px rgba(15,23,42,0.05)'; e.currentTarget.style.transform = 'none'; e.currentTarget.style.borderColor = c.ring; }}
      >
        {folderTileInner(folder, c, emoji)}
      </div>
    );
  };

  // ── Arrange modal (dnd-kit) — smooth, constrained drag for the CURRENT level's categories + items.
  // Deferred to a function (called at render time in the return) so its .map callbacks don't run
  // eagerly here and touch helpers like getCategoryEmoji that are declared later in the component.
  const arrangeModal = () => (arrangeMode ? createPortal((
    <div onClick={(e) => { if (e.target === e.currentTarget && !savingArrange) cancelArrange(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: isMobile ? '16px 10px' : '40px 16px', overflowY: 'auto' }}>
      <div style={{ width: '100%', maxWidth: '760px', background: '#fff', borderRadius: '18px', boxShadow: '0 24px 60px rgba(15,23,42,0.3)', overflow: 'hidden' }}>
        {/* header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '16px 18px', borderBottom: '1px solid #eef2f7', position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>⇅ Arrange</div>
          <div style={{ fontSize: '12px', color: '#94a3b8', marginRight: 'auto' }}>{menuPath.length ? menuPath.map(p => capitalizeFirst(p.name)).join(' › ') : 'Top level'} · drag to reorder</div>
          <button type="button" onClick={cancelArrange} disabled={savingArrange}
            style={{ padding: '8px 14px', borderRadius: '9px', border: '1px solid #e5e7eb', background: '#fff', color: '#6b7280', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
          <button type="button" onClick={saveArrange} disabled={savingArrange}
            style={{ padding: '8px 18px', borderRadius: '9px', border: 'none', background: savingArrange ? '#9ca3af' : '#16a34a', color: '#fff', fontSize: '13px', fontWeight: 700, cursor: savingArrange ? 'not-allowed' : 'pointer' }}>{savingArrange ? 'Saving…' : 'Done'}</button>
        </div>
        <div style={{ padding: '18px', maxHeight: isMobile ? '75vh' : '70vh', overflowY: 'auto' }}>
          {/* Categories zone (its own SortableContext → items can never drop in here) */}
          {arrangeOrder.length > 1 && (
            <div style={{ marginBottom: arrangeItemOrder.length > 1 ? '24px' : 0 }}>
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '10px' }}>Categories</div>
              <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={onFolderDragEnd}>
                <SortableContext items={arrangeOrder.map(f => f.id)} strategy={rectSortingStrategy}>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(auto-fill, minmax(140px, 1fr))' : 'repeat(auto-fill, minmax(180px, 1fr))', gap: '12px' }}>
                    {arrangeOrder.map(folder => {
                      const { c, emoji } = folderPalette(folder);
                      return (
                        <SortableCell key={folder.id} id={folder.id}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', minHeight: '112px', padding: '14px', borderRadius: '15px', background: `linear-gradient(155deg, #ffffff 32%, ${c.soft} 100%)`, border: `2px dashed ${c.ring}` }}>
                            {folderTileInner(folder, c, emoji)}
                          </div>
                        </SortableCell>
                      );
                    })}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          )}
          {/* Items zone (separate SortableContext → locked to this category, can't leave it) */}
          {arrangeItemOrder.length > 1 && (
            <div>
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '10px' }}>Items</div>
              <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={onItemDragEnd}>
                <SortableContext items={arrangeItemOrder.map(it => it.id)} strategy={verticalListSortingStrategy}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {arrangeItemOrder.map(item => (
                      <SortableCell key={item.id} id={item.id}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderRadius: '12px', background: '#fff', border: '1px solid #e5e7eb' }}>
                          <span style={{ color: '#cbd5e1', fontSize: '16px', lineHeight: 1 }}>⋮⋮</span>
                          <img src={getDisplayImage(item)} alt="" style={{ width: '34px', height: '34px', borderRadius: '8px', objectFit: 'cover', background: '#f1f5f9', flex: 'none' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                          <span style={{ flex: 1, fontSize: '14px', fontWeight: 600, color: '#1f2937', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: '#64748b' }}>{formatCurrency ? formatCurrency(item.price) : item.price}</span>
                        </div>
                      </SortableCell>
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          )}
        </div>
      </div>
    </div>
  ), document.body) : null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isOnline && !editingItem) { setError('You are offline. Go online to add new items.'); return; }
    if (!currentRestaurant) return;

    try {
      setProcessing(true);
      setError('');

      // Clean up variants - parse prices and filter out empty ones
      const cleanedVariants = (formData.variants || []).filter(v => v.name && v.price).map(v => {
        const out = {
          name: v.name,
          price: parseFloat(v.price) || 0,
          description: v.description || '',
          // Recipe multiplier (Half = 0.5) — was dropped here, so every web save reset it to 1.
          ...(v.recipeMultiplier !== undefined && v.recipeMultiplier !== '' ? { recipeMultiplier: parseFloat(v.recipeMultiplier) || 1 } : {}),
          // Cost to make (optional). Sent only when the form has it (loaded or typed): '' = cleared.
          // Absent = unchanged, so a menu copy without costs can never wipe the saved ones.
          ...(v.costPrice !== undefined ? { costPrice: v.costPrice === null ? '' : v.costPrice } : {}),
        };
        // Per-variant multi-tier prices — keep only numeric ≥ 0; omit when none set.
        const prEntries = Object.entries(v.pricingRules || {})
          .map(([k, val]) => [k, parseFloat(val)])
          .filter(([, n]) => !isNaN(n) && n >= 0);
        if (prEntries.length) out.pricingRules = Object.fromEntries(prEntries);
        return out;
      });

      // Clean up modifier groups and auto-generate flat customizations
      const hasGroups = Array.isArray(formData.modifierGroups) && formData.modifierGroups.length > 0;

      const cleanedModifierGroups = hasGroups
        ? formData.modifierGroups
            .filter(g => g.name || (g.items && g.items.some(item => item.name)))
            .map(g => ({
              id: g.id,
              name: g.name || '',
              required: g.required === true,
              min: parseInt(g.min) || 0,
              max: parseInt(g.max) || 1,
              // "Show for sizes": keep only sizes this item still has (a renamed / removed size
              // must not hide the group for good — none left = every size).
              ...(() => {
                const sizeNames = cleanedVariants.map(v => String(v?.name || '').trim()).filter(Boolean);
                const keep = (Array.isArray(g.forSizes) ? g.forSizes : []).filter(sz => sizeNames.includes(sz));
                return keep.length && keep.length < sizeNames.length ? { forSizes: keep } : {};
              })(),
              items: (g.items || [])
                .filter(item => item.name)
                .map(item => ({
                  id: item.id,
                  name: item.name,
                  price: Math.max(0, parseFloat(item.price) || 0), // add-ons never take money off
                  description: item.description || ''
                }))
            }))
        : [];

      // Auto-generate flat customizations from groups for backward compat
      const cleanedCustomizations = hasGroups
        ? cleanedModifierGroups.flatMap(g => (g.items || []).map(item => ({
            id: item.id,
            name: item.name,
            price: item.price,
            description: item.description || ''
          })))
        : (formData.customizations || []).filter(c => c.name).map(c => ({
            id: c.id || Date.now().toString(),
            name: c.name,
            price: Math.max(0, parseFloat(c.price) || 0),
            description: c.description || ''
          }));

      // Check if any channel prices are set
      const dineInVal = parseFloat(formData.dineInPrice);
      const takeawayVal = parseFloat(formData.takeawayPrice);
      const deliveryVal = parseFloat(formData.deliveryPrice);
      const hasChannelPrice = (!isNaN(dineInVal) && dineInVal >= 0) || (!isNaN(takeawayVal) && takeawayVal >= 0) || (!isNaN(deliveryVal) && deliveryVal >= 0);

      // Auto-enable multi-pricing if channel prices are set but not enabled
      let currentRules = [...activePricingRules];
      if (hasChannelPrice && !multiPricingEnabled) {
        try {
          const pricingRes = await apiClient.getPricingSettings(currentRestaurant.id);
          const existing = pricingRes?.settings?.multiPricing;
          currentRules = existing?.rules || [];

          // Create default channel rules if missing
          const DEFAULT_CHANNEL_RULES = [
            { id: 'rule_dine_in', name: 'Dine-In', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: true, order: 0 },
            { id: 'rule_takeaway', name: 'Takeaway', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: true, order: 1 },
            { id: 'rule_delivery', name: 'Delivery', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: true, order: 2 },
          ];
          for (const def of DEFAULT_CHANNEL_RULES) {
            const names = def.name === 'Dine-In' ? DINEIN_NAMES : def.name === 'Takeaway' ? TAKEAWAY_NAMES : DELIVERY_NAMES;
            const exists = currentRules.some(r => names.includes((r.name || '').toLowerCase().trim()));
            if (!exists) currentRules.push(def);
          }

          await apiClient.updatePricingSettings(currentRestaurant.id, {
            multiPricing: { enabled: true, rules: currentRules }
          });
          setMultiPricingEnabled(true);
          setActivePricingRules(currentRules);
        } catch (pricingError) {
          console.error('Failed to auto-enable multi-pricing:', pricingError);
        }
      }

      // Clean up pricing rules — only keep numeric values
      const cleanedPricingRules = {};
      // Merge extra zone rules (AC, Non-AC, etc.)
      if (formData.pricingRules) {
        for (const [ruleId, val] of Object.entries(formData.pricingRules)) {
          const parsed = parseFloat(val);
          if (!isNaN(parsed) && parsed >= 0) {
            cleanedPricingRules[ruleId] = parsed;
          }
        }
      }

      // Map channel prices to rule IDs
      const rulesToSearch = currentRules.length > 0 ? currentRules : activePricingRules;
      const dineInRule = rulesToSearch.find(r => DINEIN_NAMES.includes((r.name || '').toLowerCase().trim()));
      const takeawayRule = rulesToSearch.find(r => TAKEAWAY_NAMES.includes((r.name || '').toLowerCase().trim()));
      const deliveryRule = rulesToSearch.find(r => DELIVERY_NAMES.includes((r.name || '').toLowerCase().trim()));
      if (dineInRule && !isNaN(dineInVal) && dineInVal >= 0) cleanedPricingRules[dineInRule.id] = dineInVal;
      if (takeawayRule && !isNaN(takeawayVal) && takeawayVal >= 0) cleanedPricingRules[takeawayRule.id] = takeawayVal;
      if (deliveryRule && !isNaN(deliveryVal) && deliveryVal >= 0) cleanedPricingRules[deliveryRule.id] = deliveryVal;

      // When variants exist, auto-set base price to lowest variant price (Square-style)
      const effectivePrice = cleanedVariants.length > 0
        ? Math.min(...cleanedVariants.map(v => v.price))
        : parseFloat(formData.price);

      const itemData = {
        ...formData,
        price: formData.complimentary === true ? 0 : (effectivePrice || parseFloat(formData.price) || 0),
        // Sent only when on, or when switching a free dish back to paid — other dishes' saves stay as before.
        complimentary: formData.complimentary === true ? true : (editingItem?.complimentary === true ? false : undefined),
        restaurantId: currentRestaurant.id,
        // Size picker heading: sent only when set, or to clear one — other dishes' saves stay as before.
        choiceTitle: (() => {
          const t = cleanedVariants.length ? String(formData.choiceTitle || '').trim() : '';
          return t || (editingItem?.choiceTitle ? '' : undefined);
        })(),
        variants: cleanedVariants,
        customizations: cleanedCustomizations,
        modifierGroups: cleanedModifierGroups,
        pricingRules: cleanedPricingRules,
        // Per-sale amount is typed as text (so "0.25" can be typed); save a number, default 1.
        deductionQuantity: parseFloat(formData.deductionQuantity) > 0 ? parseFloat(formData.deductionQuantity) : 1,
        // Classic "Track stock" count: the value this form opened with, so the server applies only
        // the owner's change to the live stock (never resets it to a stale number).
        ...(editingItem && editingItem.isStockManaged ? { baseStockQuantity: editingItem.stockQuantity ?? null } : {}),
      };

      if (editingItem) {
        // Update existing item
        if (!isOnline && !getOfflineEngineEnabled()) {
          setError('You are offline. Go online to make changes.');
          return;
        }
        if (!isOnline && getOfflineEngineEnabled()) {
          // Offline: queue update for later sync, update local state + caches
          const updateFields = {
            name: itemData.name,
            price: itemData.price,
            description: itemData.description,
            category: itemData.category,
            subCategory: itemData.subCategory || null,
            kraItemClassCode: itemData.kraItemClassCode || null,
            kraTaxBand: itemData.kraTaxBand || null,
            veg: itemData.veg,
            ...(itemData.costPrice !== undefined ? { costPrice: itemData.costPrice } : {}),
            variants: itemData.variants,
            customizations: itemData.customizations,
            modifierGroups: itemData.modifierGroups, // was missing → modifier changes made offline were lost
            pricingRules: itemData.pricingRules,
            featured: itemData.featured || false,
            badge: itemData.badge || '',
            hideOnQr: itemData.hideOnQr === true,
            ...(itemData.choiceTitle !== undefined ? { choiceTitle: itemData.choiceTitle } : {}),
            ...(itemData.complimentary !== undefined ? { complimentary: itemData.complimentary } : {}),
          };
          await queueOfflineOrder({
            restaurantId: currentRestaurant.id,
            _offlineAction: 'update_menu_item',
            _menuItemId: editingItem.id,
            _menuUpdateData: updateFields,
            _restaurantId: currentRestaurant.id,
            idempotencyKey: generateIdempotencyKey(),
          });
          updateMenuItemInAllCaches(currentRestaurant.id, editingItem.id, updateFields).catch(() => {});
        } else {
          await apiClient.updateMenuItem(editingItem.id, itemData, currentRestaurant?.id);
        }
        setMenuItems(items => items.map(item =>
          item.id === editingItem.id ? { ...itemData, id: editingItem.id } : item
        ));
        setSuccessMessage(!isOnline
          ? `${formData.name} updated offline — will sync when online`
          : t('menu.itemUpdatedSuccess', { name: formData.name })
        );
        setTimeout(() => setSuccessMessage(''), 3000);
      } else {
        // Add new item
        // Ensure the category exists in backend before saving item
        if (itemData.category && currentRestaurant?.id) {
          const categoryId = itemData.category.toLowerCase();
          const categoryExists = categories.some(c => (c.id || '').toLowerCase() === categoryId);
          if (!categoryExists) {
            try {
              // Create category if it doesn't exist
              const categoryName = categoryId.charAt(0).toUpperCase() + categoryId.slice(1).replace(/-/g, ' ');
              await apiClient.createCategory(currentRestaurant.id, { name: categoryName, emoji: '🍽️', description: '' });
              // Refresh categories
              const categoriesResponse = await apiClient.getCategories(currentRestaurant.id);
              if (categoriesResponse.categories) {
                setCategories(categoriesResponse.categories);
              }
            } catch (catError) {
              console.log('Category might already exist or failed to create:', catError.message);
            }
          }
        }

        const response = await apiClient.createMenuItem(currentRestaurant.id, itemData);
        const newItem = response.menuItem;
        setMenuItems(items => [...items, newItem]);

        // If there are temporary images, upload them now
        if (formData.tempImages && formData.tempImages.length > 0) {
          try {
            const files = formData.tempImages.map(temp => temp.file);
            const uploadResponse = await apiClient.uploadMenuItemImages(newItem.id, files, currentRestaurant?.id);

            if (uploadResponse.success) {
              // Update the new item with uploaded images
              setMenuItems(items => items.map(item =>
                item.id === newItem.id
                  ? { ...item, images: uploadResponse.images }
                  : item
              ));
            }
          } catch (uploadError) {
            console.error('Error uploading temporary images:', uploadError);
          }
        }

        // Show success notification
        setSuccessMessage(t('menu.itemAddedSuccess', { name: formData.name }));
        setTimeout(() => setSuccessMessage(''), 3000);
      }

      // Close modal on success
      resetForm();
    } catch (error) {
      console.error('Error saving menu item:', error);
      // Show error notification and close modal
      setError(editingItem ? t('menu.failedUpdateItem', { error: error.message || error }) : t('menu.failedAddItem', { error: error.message || error }));
      setTimeout(() => setError(''), 5000);
      resetForm();
    } finally {
      setProcessing(false);
    }
  };

  // Helper functions for variants and customizations
  const addVariant = () => {
    setFormData({
      ...formData,
      variants: [...(formData.variants || []), { name: '', price: '', description: '' }]
    });
  };

  const addBarServingVariants = () => {
    const templates = [
      { name: t('menu.variantPeg30ml'), price: '', description: '' },
      { name: t('menu.variantLarge60ml'), price: '', description: '' },
      { name: t('menu.variantBottle'), price: '', description: '' },
      { name: t('menu.variantPitcher'), price: '', description: '' }
    ];
    setFormData({
      ...formData,
      variants: [...(formData.variants || []), ...templates]
    });
  };

  const addBakeryPackVariants = () => {
    const templates = [
      { name: t('menu.variantSinglePiece'), price: '', description: '' },
      { name: t('menu.variantBoxOf6'), price: '', description: '' },
      { name: t('menu.variantBoxOf12'), price: '', description: '' }
    ];
    setFormData({
      ...formData,
      variants: [...(formData.variants || []), ...templates]
    });
  };

  const addIceCreamScoopVariants = () => {
    const templates = [
      { name: t('menu.variantSingleScoop'), price: '', description: '' },
      { name: t('menu.variantDoubleScoop'), price: '', description: '' },
      { name: t('menu.variantTripleScoop'), price: '', description: '' }
    ];
    setFormData({
      ...formData,
      variants: [...(formData.variants || []), ...templates]
    });
  };

  const removeVariant = (index) => {
    setFormData({
      ...formData,
      variants: formData.variants.filter((_, i) => i !== index)
    });
  };

  const updateVariant = (index, field, value) => {
    const updatedVariants = [...(formData.variants || [])];
    updatedVariants[index] = { ...updatedVariants[index], [field]: value };
    setFormData({ ...formData, variants: updatedVariants });
  };

  // Set/clear a per-variant multi-tier (zone) price. Blank clears it → resolver falls back to
  // the variant's base price. Stored on variant.pricingRules[ruleId].
  const updateVariantPricingRule = (index, ruleId, value) => {
    const updatedVariants = [...(formData.variants || [])];
    const v = { ...updatedVariants[index] };
    const pr = { ...(v.pricingRules || {}) };
    if (value === '' || value == null) delete pr[ruleId];
    else pr[ruleId] = value;
    v.pricingRules = pr;
    updatedVariants[index] = v;
    setFormData({ ...formData, variants: updatedVariants });
  };

  const addCustomization = () => {
    setFormData({
      ...formData,
      customizations: [...(formData.customizations || []), { id: Date.now().toString(), name: '', price: '', description: '' }]
    });
  };

  const removeCustomization = (index) => {
    setFormData({
      ...formData,
      customizations: formData.customizations.filter((_, i) => i !== index)
    });
  };

  const updateCustomization = (index, field, value) => {
    const updatedCustomizations = [...(formData.customizations || [])];
    updatedCustomizations[index] = { ...updatedCustomizations[index], [field]: value };
    setFormData({ ...formData, customizations: updatedCustomizations });
  };

  // ---- Modifier Group helpers ----
  const addModifierGroup = () => {
    setFormData(prev => ({
      ...prev,
      modifierGroups: [...(prev.modifierGroups || []), {
        id: `grp_${Date.now()}`,
        name: '',
        required: false,
        min: 0,
        max: 5,
        items: []
      }]
    }));
  };

  const updateModifierGroup = (groupIndex, field, value) => {
    setFormData(prev => {
      const groups = [...(prev.modifierGroups || [])];
      groups[groupIndex] = { ...groups[groupIndex], [field]: value };
      return { ...prev, modifierGroups: groups };
    });
  };

  const removeModifierGroup = (groupIndex) => {
    setFormData(prev => {
      const groups = (prev.modifierGroups || []).filter((_, i) => i !== groupIndex);
      // While a product has groups, its flat `customizations` are only a copy of them. Removing the
      // last group must clear that copy too — otherwise the removed modifier was saved back as a
      // plain add-on ("Add Toppings/Extras: MILD" at billing).
      return { ...prev, modifierGroups: groups, ...(groups.length === 0 ? { customizations: [] } : {}) };
    });
  };

  const addItemToGroup = (groupIndex) => {
    setFormData(prev => {
      const groups = [...(prev.modifierGroups || [])];
      const group = { ...groups[groupIndex] };
      group.items = [...(group.items || []), {
        id: `cust_${Date.now()}_${Math.random().toString(36).substr(2, 7)}`,
        name: '',
        price: '',
        description: ''
      }];
      groups[groupIndex] = group;
      return { ...prev, modifierGroups: groups };
    });
  };

  const updateGroupItem = (groupIndex, itemIndex, field, value) => {
    setFormData(prev => {
      const groups = [...(prev.modifierGroups || [])];
      const group = { ...groups[groupIndex] };
      const items = [...(group.items || [])];
      items[itemIndex] = { ...items[itemIndex], [field]: value };
      group.items = items;
      groups[groupIndex] = group;
      return { ...prev, modifierGroups: groups };
    });
  };

  const removeGroupItem = (groupIndex, itemIndex) => {
    setFormData(prev => {
      const groups = [...(prev.modifierGroups || [])];
      const group = { ...groups[groupIndex] };
      group.items = (group.items || []).filter((_, i) => i !== itemIndex);
      groups[groupIndex] = group;
      return { ...prev, modifierGroups: groups };
    });
  };

  const migrateCustomizationsToGroup = () => {
    const existing = formData.customizations || [];
    if (existing.length === 0) return;
    const migratedGroup = {
      id: `grp_${Date.now()}`,
      name: t('menu.addOns') || 'Add-ons',
      required: false,
      min: 0,
      max: existing.length,
      items: existing.map(c => ({
        id: c.id || `cust_${Date.now()}_${Math.random().toString(36).substr(2, 7)}`,
        name: c.name,
        price: c.price || 0,
        description: c.description || ''
      }))
    };
    setFormData(prev => ({
      ...prev,
      modifierGroups: [migratedGroup],
      customizations: []
    }));
  };

  const handleEdit = useCallback((item) => {
    console.log('Editing item:', item);
    setFormData({
      name: item.name || '',
      description: item.description || '',
      price: item.price?.toString() || '',
      costPrice: item.costPrice != null ? String(item.costPrice) : undefined, // undefined = don't send (unchanged)
      category: item.category || '',
      subCategory: item.subCategory || '',
      kraItemClassCode: item.kraItemClassCode || '',
      kraTaxBand: item.kraTaxBand || '',
      isVeg: item.isVeg !== false,
      shortCode: item.shortCode || '',
      image: item.image || '',
      images: item.images || [],
      isAvailable: item.isAvailable !== false,
      stockQuantity: item.stockQuantity ?? null,
      isStockManaged: item.isStockManaged || false,
      lowStockThreshold: item.lowStockThreshold ?? 5,
      availabilitySchedule: item.availabilitySchedule || null,
      stockUnit: item.stockUnit || 'pcs',
      deductionQuantity: item.deductionQuantity ?? 1,
      soldByWeight: item.soldByWeight || false,
      priceUnit: item.priceUnit || 'per_kg',
      pluCode: item.pluCode || '',
      variants: item.variants || [],
      customizations: item.customizations || [],
      modifierGroups: item.modifierGroups || [],
      spiritCategory: item.spiritCategory || '',
      ingredients: item.ingredients || '',
      abv: item.abv?.toString() || '',
      servingUnit: item.servingUnit || '',
      bottleSize: item.bottleSize || '',
      unit: item.unit || '',
      weight: item.weight || '',
      shelfLife: item.shelfLife?.toString() || '',
      mfgDate: item.mfgDate || '',
      expiryDate: item.expiryDate || '',
      servingSize: item.servingSize || '',
      scoopOptions: item.scoopOptions?.toString() || '',
      hideImage: item.hideImage || false,
      pricingRules: item.pricingRules || {},
      taxInclusive: item.taxInclusive != null ? item.taxInclusive : null,
      hsnCode: item.hsnCode || '',
      featured: item.featured || false,
      badge: item.badge || '',
      hideOnQr: item.hideOnQr === true,
      choiceTitle: item.choiceTitle || '',
      complimentary: item.complimentary === true,
      // Pre-populate channel prices from pricing rules
      dineInPrice: (() => {
        const rule = activePricingRules.find(r => DINEIN_NAMES.includes((r.name || '').toLowerCase().trim()));
        return rule && item.pricingRules?.[rule.id] != null ? String(item.pricingRules[rule.id]) : '';
      })(),
      takeawayPrice: (() => {
        const rule = activePricingRules.find(r => TAKEAWAY_NAMES.includes((r.name || '').toLowerCase().trim()));
        return rule && item.pricingRules?.[rule.id] != null ? String(item.pricingRules[rule.id]) : '';
      })(),
      deliveryPrice: (() => {
        const rule = activePricingRules.find(r => DELIVERY_NAMES.includes((r.name || '').toLowerCase().trim()));
        return rule && item.pricingRules?.[rule.id] != null ? String(item.pricingRules[rule.id]) : '';
      })(),
    });
    setEditingItem(item);
    setShowAddForm(true);
    setShowAdvancedOptions(false); // Collapse advanced options when editing
    // Don't trigger any loading states - just open the form
  }, [activePricingRules]);

  const handleDelete = useCallback((itemId) => {
    if (!isOnline) { setError('You are offline. Go online to make changes.'); return; }
    const item = menuItems.find(i => i.id === itemId);
    setDeleteConfirmItem(item || { id: itemId, name: '' });
  }, [isOnline, menuItems]);

  const confirmDelete = useCallback(async () => {
    if (!deleteConfirmItem) return;
    try {
      setIsDeleting(true);
      await apiClient.deleteMenuItem(deleteConfirmItem.id, currentRestaurant?.id);
      setMenuItems(items => items.filter(item => item.id !== deleteConfirmItem.id));
      setDeleteConfirmItem(null);
    } catch (error) {
      console.error('Error deleting menu item:', error);
      setError(t('menu.failedDeleteItem'));
    } finally {
      setIsDeleting(false);
    }
  }, [deleteConfirmItem, currentRestaurant?.id]);


  // ---- Menu Export Handler ----
  const handleExportMenu = useCallback(async (format) => {
    setExportLoading(true);
    try {
      const activeItems = menuItems.filter(item => item.status !== 'deleted');
      if (activeItems.length === 0) { setError('No menu items to export'); setExportLoading(false); return; }

      // Build category map for display names
      const catMap = {};
      (categories || []).forEach(c => { catMap[c.id || c.name] = c.name; });

      // Report group of each item's category (only for restaurants that use groups)
      const groupName = {};
      (reportGroups || []).forEach(g => { groupName[g.id] = g.name; });

      // Build export rows with all details
      const rows = activeItems.map(item => {
        const recipe = menuItemRecipes[item.id];
        const ingredientsList = recipe?.ingredients?.map(ing =>
          `${ing.inventoryItemName || ing.itemName || ing.name}${ing.quantity ? ` (${ing.quantity} ${ing.unit || ''})`.trim() : ''}`
        ).join(', ') || '';
        const variantsList = (item.variants || []).map(v => `${v.name}: ${v.price}`).join(', ');
        const customizationsList = (item.customizations || []).map(c => `${c.name}${c.price ? `: ${c.price}` : ''}`).join(', ');
        const allergensList = (item.allergens || []).join(', ');

        return {
          'Short Code': item.shortCode || '',
          'Name': item.name || '',
          'Category': catMap[item.category] || item.category || '',
          ...(reportGroups.length > 0 ? { 'Report Group': groupName[groupOfCategory(reportGroups, { id: item.category, name: catMap[item.category] })] || '' } : {}),
          'Price': item.price || 0,
          'Cost Price': item.costPrice != null ? item.costPrice : '',
          'Description': item.description || '',
          'Veg/Non-Veg': item.isVeg === true ? 'Veg' : item.isVeg === false ? 'Non-Veg' : '',
          'Available': item.isAvailable !== false ? 'Yes' : 'No',
          'Tax Inclusive': item.taxInclusive === true ? 'Yes' : item.taxInclusive === false ? 'No' : 'Default',
          'Variants': variantsList,
          'Customizations': customizationsList,
          'Allergens': allergensList,
          'Stock Managed': item.isStockManaged ? 'Yes' : 'No',
          'Stock Qty': item.isStockManaged ? (item.stockQuantity ?? '') : '',
          'Low Stock Threshold': item.isStockManaged ? (item.lowStockThreshold ?? 5) : '',
          'Sold By Weight': item.soldByWeight ? 'Yes' : 'No',
          'Price Unit': item.priceUnit || '',
          'PLU Code': item.pluCode || '',
          'Recipe Linked': recipe ? 'Yes' : 'No',
          'Ingredients': ingredientsList,
          'Servings': recipe?.servings || '',
          'Prep Time (min)': recipe?.prepTime || '',
          'Cook Time (min)': recipe?.cookTime || '',
          ...(isBarMode ? {
            'Spirit Category': item.spiritCategory || '',
            'ABV %': item.abv || '',
            'Serving Unit': item.servingUnit || '',
            'Bottle Size': item.bottleSize || '',
          } : {}),
          ...(isBakeryMode ? {
            'Unit': item.unit || '',
            'Weight': item.weight || '',
            'Shelf Life': item.shelfLife || '',
          } : {}),
        };
      });

      const restaurantName = (currentRestaurant?.name || 'Menu').replace(/[^a-zA-Z0-9 ]/g, '').trim();
      const dateStr = new Date().toISOString().split('T')[0];
      const fileName = `${restaurantName}-Menu-${dateStr}`;

      if (format === 'csv') {
        // CSV export
        const headers = Object.keys(rows[0]);
        const csvContent = [
          headers.join(','),
          ...rows.map(row => headers.map(h => {
            const val = String(row[h] ?? '');
            return val.includes(',') || val.includes('"') || val.includes('\n') ? `"${val.replace(/"/g, '""')}"` : val;
          }).join(','))
        ].join('\n');
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `${fileName}.csv`; a.click();
        URL.revokeObjectURL(url);

      } else if (format === 'excel') {
        // Excel export using xlsx library
        const XLSX = (await import('xlsx')).default || await import('xlsx');
        const ws = XLSX.utils.json_to_sheet(rows);
        // Auto-width columns
        const colWidths = Object.keys(rows[0]).map(key => ({
          wch: Math.max(key.length, ...rows.map(r => String(r[key] ?? '').length).slice(0, 50)) + 2
        }));
        ws['!cols'] = colWidths;
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Menu');
        XLSX.writeFile(wb, `${fileName}.xlsx`);

      } else if (format === 'pdf') {
        // PDF: generate a clean HTML table and open print dialog
        const headers = Object.keys(rows[0]).filter(h => !['Variants', 'Customizations', 'Allergens', 'Ingredients'].includes(h) || rows.some(r => r[h]));
        const htmlContent = `<!DOCTYPE html><html><head><title>${restaurantName} - Menu</title><style>
          @page { size: landscape; margin: 10mm; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 10px; color: #1f2937; }
          h1 { font-size: 18px; margin-bottom: 4px; }
          h2 { font-size: 12px; font-weight: 400; color: #6b7280; margin-bottom: 12px; }
          table { width: 100%; border-collapse: collapse; }
          th { background: #f3f4f6; padding: 6px 8px; text-align: left; font-weight: 600; border: 1px solid #d1d5db; white-space: nowrap; }
          td { padding: 5px 8px; border: 1px solid #e5e7eb; }
          tr:nth-child(even) { background: #f9fafb; }
          .veg { color: #16a34a; } .nonveg { color: #dc2626; }
        </style></head><body>
          <h1>${restaurantName}</h1>
          <h2>Complete Menu Export &mdash; ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} &mdash; ${activeItems.length} items</h2>
          <table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(row => `<tr>${headers.map(h => {
            let val = String(row[h] ?? '');
            if (h === 'Veg/Non-Veg') val = val === 'Veg' ? '<span class="veg">● Veg</span>' : val === 'Non-Veg' ? '<span class="nonveg">● Non-Veg</span>' : '';
            return `<td>${val}</td>`;
          }).join('')}</tr>`).join('')}</tbody></table></body></html>`;
        const printWin = window.open('', '_blank');
        printWin.document.write(htmlContent);
        printWin.document.close();
        printWin.onload = () => { printWin.print(); };
      }

      setShowExportModal(false);
      setSuccessMessage(`Menu exported as ${format === 'excel' ? 'Excel' : format === 'csv' ? 'CSV' : 'PDF'} successfully`);
      setTimeout(() => setSuccessMessage(''), 3000);
    } catch (err) {
      console.error('Export error:', err);
      setError('Failed to export menu: ' + (err.message || 'Unknown error'));
    } finally {
      setExportLoading(false);
    }
  }, [menuItems, categories, menuItemRecipes, currentRestaurant, isBarMode, isBakeryMode, reportGroups]);

  const handleBulkDeleteClick = () => {
    if (!isOnline) { setError('You are offline. Go online to make changes.'); return; }
    console.log('🗑️ Bulk delete clicked. Current restaurant:', currentRestaurant);

    if (!currentRestaurant?.id) {
      console.error('❌ No restaurant selected for bulk delete');
      setError(t('menu.noRestaurantRefresh'));
      return;
    }

    const activeItemsCount = menuItems.filter(item => item.status !== 'deleted').length;

    if (activeItemsCount === 0) {
      setError(t('menu.noItemsToDelete'));
      return;
    }

    console.log('✅ Showing bulk delete confirmation for', activeItemsCount, 'items');
    // Show confirmation modal
    setShowBulkDeleteConfirm(true);
  };

  const confirmBulkDelete = async () => {
    if (!bulkDeleteReason.trim()) return;
    try {
      setOperationLoading(true);
      setShowBulkDeleteConfirm(false);

      const response = await apiClient.bulkDeleteMenuItems(currentRestaurant.id, bulkDeleteReason.trim());
      setBulkDeleteReason('');

      // Clear all menu items from state
      setMenuItems([]);

      // Show success message
      setSuccessMessage(t('menu.deletedItemsSuccess', { count: response.deletedCount }));

      // Clear success message after 5 seconds
      setTimeout(() => setSuccessMessage(''), 5000);

      // Reload menu data to ensure consistency
      if (currentRestaurant?.id) {
        await loadMenuData(currentRestaurant.id, false);
      }
    } catch (error) {
      console.error('Error bulk deleting menu items:', error);
      setError(t('menu.failedDeleteItems', { error: error.message || error }));

      // Clear error message after 5 seconds
      setTimeout(() => setError(''), 5000);
    } finally {
      setOperationLoading(false);
    }
  };

  const handleToggleFavorite = useCallback(async (item) => {
    if (!currentRestaurant?.id) {
      setError(t('menu.noRestaurantSelected'));
      return;
    }

    try {
      const isCurrentlyFavorite = item.isFavorite === true;

      if (!isOnline) {
        // Offline: optimistic local + cache update only (syncs on next online menu load)
        setMenuItems(prevItems => prevItems.map(menuItem =>
          menuItem.id === item.id
            ? { ...menuItem, isFavorite: !isCurrentlyFavorite }
            : menuItem
        ));
        updateMenuItemInAllCaches(currentRestaurant.id, item.id, { isFavorite: !isCurrentlyFavorite }).catch(() => {});
        return;
      }

      if (isCurrentlyFavorite) {
        await apiClient.unmarkMenuItemAsFavorite(currentRestaurant.id, item.id);
      } else {
        await apiClient.markMenuItemAsFavorite(currentRestaurant.id, item.id);
      }

      // Update the menu item in state
      setMenuItems(prevItems => prevItems.map(menuItem =>
        menuItem.id === item.id
          ? { ...menuItem, isFavorite: !isCurrentlyFavorite }
          : menuItem
      ));

      // Reload menu data to sync with backend
      await loadMenuData(currentRestaurant.id, false);
    } catch (error) {
      console.error('Error toggling favorite:', error);
      setError(t('menu.failedUpdateFavorite'));
    }
  }, [currentRestaurant?.id, isOnline, loadMenuData]);

  // Move an item up/down in the public-menu order. Plain function (not memoized) so it
  // always closes over the freshest menuItems/menuDirectItems. Swaps the item with its
  // visible neighbour inside the MASTER list, then persists the full order (unlisted items
  // keep their place server-side). Optimistic, reverts on failure. Scoped to the current
  // restaurant only. Disabled while a search is active (index math wouldn't be meaningful).
  const handleMoveItem = async (item, direction) => {
    if (!currentRestaurant?.id || searchTerm) return;
    const visible = menuDirectItems;
    const vIdx = visible.findIndex(x => x.id === item.id);
    if (vIdx === -1) return;
    const neighbor = visible[vIdx + (direction === 'up' ? -1 : 1)];
    if (!neighbor) return; // already at an end of the visible list
    const before = menuItems;
    const full = [...menuItems];
    const a = full.findIndex(x => x.id === item.id);
    const b = full.findIndex(x => x.id === neighbor.id);
    if (a === -1 || b === -1) return;
    [full[a], full[b]] = [full[b], full[a]];
    const reordered = full.map((it, i) => ({ ...it, order: i }));
    setMenuItems(reordered); // optimistic
    if (!isOnline) return; // offline: local reorder only (won't persist until back online)
    try {
      await apiClient.reorderMenu(currentRestaurant.id, { itemOrder: reordered.map(x => x.id) });
    } catch (error) {
      console.error('Error reordering menu:', error);
      setMenuItems(before); // revert
      setError(t('menu.failedReorder') || 'Could not save the new order. Please try again.');
    }
  };

  const [hideImageToast, setHideImageToast] = useState(null);
  const handleToggleHideImage = useCallback(async (item) => {
    if (!currentRestaurant?.id) return;
    const newVal = !item.hideImage;
    // Optimistic update
    setMenuItems(prev => prev.map(m => m.id === item.id ? { ...m, hideImage: newVal } : m));
    setHideImageToast({ message: newVal ? `Image hidden for "${item.name}"` : `Image visible for "${item.name}"`, type: 'loading' });
    try {
      await apiClient.updateMenuItem(item.id, { hideImage: newVal }, currentRestaurant.id);
      updateMenuItemInAllCaches(currentRestaurant.id, item.id, { hideImage: newVal }).catch(() => {});
      setHideImageToast({ message: newVal ? `Image hidden for "${item.name}"` : `Image shown for "${item.name}"`, type: 'success' });
      setTimeout(() => setHideImageToast(null), 2000);
    } catch (e) {
      console.error('Failed to toggle hideImage:', e);
      setMenuItems(prev => prev.map(m => m.id === item.id ? { ...m, hideImage: !newVal } : m));
      setHideImageToast({ message: `Failed to update "${item.name}"`, type: 'error' });
      setTimeout(() => setHideImageToast(null), 3000);
    }
  }, [currentRestaurant?.id]);

  const handleToggleAvailability = useCallback(async (itemId, currentStatus) => {
    try {
      setOperationLoading(true);
      const updatedData = { isAvailable: !currentStatus };

      if (!isOnline) {
        if (!getOfflineEngineEnabled()) {
          setError('You are offline. Go online to make changes.');
          return;
        }
        // Queue for later sync
        await queueOfflineOrder({
          restaurantId: currentRestaurant?.id,
          _offlineAction: 'update_menu_item',
          _menuItemId: itemId,
          _menuUpdateData: updatedData,
          _restaurantId: currentRestaurant?.id,
          idempotencyKey: generateIdempotencyKey(),
        });
        // Update all caches so dashboard reflects the change
        updateMenuItemInAllCaches(currentRestaurant?.id, itemId, updatedData).catch(() => {});
      } else {
        await apiClient.updateMenuItem(itemId, updatedData, currentRestaurant?.id);
      }

      setMenuItems(items => items.map(item =>
        item.id === itemId ? { ...item, isAvailable: !currentStatus } : item
      ));
    } catch (error) {
      console.error('Error updating availability:', error);
      setError(t('menu.failedUpdateAvailability'));
    } finally {
      setOperationLoading(false);
    }
  }, [isOnline, currentRestaurant?.id]);

  // ─── Recipe Modal State & Handlers (reuses RecipeFormBody from Inventory) ───
  const [showMenuRecipeModal, setShowMenuRecipeModal] = useState(false);
  const [menuRecipeItem, setMenuRecipeItem] = useState(null); // the menu item this recipe is for
  const [menuRecipeFormData, setMenuRecipeFormData] = useState({
    name: '', description: '', category: '', servings: 1, prepTime: 0, cookTime: 0,
    ingredients: [{ inventoryItemId: '', inventoryItemName: '', quantity: 1, unit: '' }],
    instructions: [''], notes: '',
  });
  const [menuRecipeInventoryItems, setMenuRecipeInventoryItems] = useState([]);
  const [menuRecipeGenerating, setMenuRecipeGenerating] = useState(false);
  const [menuRecipeGeneratingSteps, setMenuRecipeGeneratingSteps] = useState(false);
  const [menuRecipeSaving, setMenuRecipeSaving] = useState(false);
  const [menuRecipeError, setMenuRecipeError] = useState(null);

  const menuRecipeAddIngredient = () => {
    setMenuRecipeFormData(prev => ({
      ...prev, ingredients: [...prev.ingredients, { inventoryItemId: '', inventoryItemName: '', quantity: 1, unit: '', type: 'inventory', subRecipeId: null }]
    }));
  };
  const menuRecipeRemoveIngredient = (index) => {
    setMenuRecipeFormData(prev => ({
      ...prev, ingredients: prev.ingredients.filter((_, i) => i !== index)
    }));
  };
  const menuRecipeUpdateIngredient = (index, field, value) => {
    setMenuRecipeFormData(prev => {
      const newIngredients = [...prev.ingredients];
      newIngredients[index] = { ...newIngredients[index], [field]: value };
      if (field === 'type') {
        // Reset fields when switching between inventory item and sub-recipe
        if (value === 'recipe') {
          newIngredients[index].inventoryItemId = '';
          newIngredients[index].inventoryItemName = '';
          newIngredients[index].unit = 'servings';
        } else {
          newIngredients[index].subRecipeId = null;
          newIngredients[index].unit = '';
        }
      } else if (field === 'inventoryItemId') {
        const selectedItem = menuRecipeInventoryItems.find(item => item.id === value);
        newIngredients[index].inventoryItemName = selectedItem ? selectedItem.name : '';
      } else if (field === 'subRecipeId') {
        const allRecipesList = Object.values(menuItemRecipes);
        const selectedRecipe = allRecipesList.find(r => r.id === value);
        newIngredients[index].inventoryItemName = selectedRecipe ? selectedRecipe.name : '';
      }
      return { ...prev, ingredients: newIngredients };
    });
  };
  const menuRecipeAddInstruction = () => {
    setMenuRecipeFormData(prev => ({ ...prev, instructions: [...prev.instructions, ''] }));
  };
  const menuRecipeRemoveInstruction = (index) => {
    setMenuRecipeFormData(prev => ({ ...prev, instructions: prev.instructions.filter((_, i) => i !== index) }));
  };
  const menuRecipeUpdateInstruction = (index, value) => {
    setMenuRecipeFormData(prev => {
      const newInstructions = [...prev.instructions];
      newInstructions[index] = value;
      return { ...prev, instructions: newInstructions };
    });
  };

  // AI generate full recipe (same logic as inventory page)
  const menuRecipeGenerateFull = async () => {
    if (!currentRestaurant?.id || !menuRecipeFormData.name) return;
    try {
      setMenuRecipeGenerating(true); setMenuRecipeError(null);
      const result = await apiClient.generateFullRecipe(currentRestaurant.id, {
        name: menuRecipeFormData.name,
        servings: menuRecipeFormData.servings || 1,
      });
      if (result) {
        const unmatchedToCreate = [];
        const mappedIngredients = (result.ingredients || []).map(aiIng => {
          const normalizedName = (aiIng.itemName || '').toLowerCase().trim();
          const match = menuRecipeInventoryItems.find(inv => {
            const invName = (inv.name || '').toLowerCase().trim();
            return invName === normalizedName || invName.includes(normalizedName) || normalizedName.includes(invName);
          });
          if (!match) {
            unmatchedToCreate.push({ name: aiIng.itemName, unit: aiIng.unit || 'g', category: result.category || 'Other' });
          }
          return {
            inventoryItemId: match ? match.id : '',
            inventoryItemName: match ? match.name : aiIng.itemName,
            quantity: aiIng.quantity || 0,
            unit: aiIng.unit || '',
            type: 'inventory',
            subRecipeId: null,
            _unmatched: !match,
          };
        });

        // Auto-create missing inventory items
        for (const newItem of unmatchedToCreate) {
          try {
            const created = await apiClient.createInventoryItem(currentRestaurant.id, {
              name: newItem.name, unit: newItem.unit, category: newItem.category,
              currentStock: 0, minimumStock: 0, costPerUnit: 0,
            });
            const newId = created?.item?.id || created?.id;
            const idx = mappedIngredients.findIndex(m => m._unmatched && m.inventoryItemName === newItem.name);
            if (idx !== -1 && newId) {
              mappedIngredients[idx].inventoryItemId = newId;
              mappedIngredients[idx]._unmatched = false;
              menuRecipeInventoryItems.push({ id: newId, name: newItem.name, unit: newItem.unit });
            }
          } catch (e) { console.warn(`Failed to create inventory item "${newItem.name}":`, e); }
        }

        // Reload inventory items to include newly created ones
        try {
          const invResponse = await apiClient.getInventoryItems(currentRestaurant.id);
          setMenuRecipeInventoryItems(invResponse.items || invResponse || []);
        } catch (e) { /* keep existing */ }

        setMenuRecipeFormData(prev => ({
          ...prev,
          category: result.category || prev.category,
          servings: result.servings || prev.servings,
          prepTime: result.prepTime || prev.prepTime,
          cookTime: result.cookTime || prev.cookTime,
          description: result.description || prev.description,
          instructions: result.instructions?.length > 0 ? result.instructions : prev.instructions,
          ingredients: mappedIngredients.length > 0 ? mappedIngredients : prev.ingredients,
        }));
      }
    } catch (error) {
      console.error('Error generating full recipe:', error);
      setMenuRecipeError(error.message || 'Failed to generate recipe with AI');
    } finally { setMenuRecipeGenerating(false); }
  };

  // AI generate steps only
  const menuRecipeGenerateSteps = async () => {
    if (!currentRestaurant?.id || !menuRecipeFormData.name) return;
    try {
      setMenuRecipeGeneratingSteps(true);
      const ingredientList = menuRecipeFormData.ingredients
        .filter(i => i.inventoryItemId)
        .map(i => `${i.quantity} ${i.unit} ${i.inventoryItemName}`).join(', ');
      const result = await apiClient.generateRecipeSteps(currentRestaurant.id, {
        name: menuRecipeFormData.name, category: menuRecipeFormData.category,
        description: menuRecipeFormData.description, ingredients: ingredientList,
        servings: menuRecipeFormData.servings,
      });
      if (result.steps?.length > 0) {
        setMenuRecipeFormData(prev => ({ ...prev, instructions: result.steps }));
      }
    } catch (error) {
      setMenuRecipeError('Failed to generate recipe steps');
    } finally { setMenuRecipeGeneratingSteps(false); }
  };

  // Save/update recipe from menu page modal
  const menuRecipeSave = async () => {
    if (!currentRestaurant?.id || !menuRecipeItem) return;
    if (!menuRecipeFormData.name || menuRecipeFormData.ingredients.length === 0) {
      setMenuRecipeError(t('menu.recipeNameRequired')); return;
    }
    try {
      setMenuRecipeSaving(true); setMenuRecipeError(null);
      const saveData = {
        ...menuRecipeFormData,
        menuItemId: menuRecipeItem.id,
        menuItemName: menuRecipeItem.name,
        ingredients: menuRecipeFormData.ingredients.map(ing => ({
          inventoryItemId: ing.inventoryItemId || '',
          inventoryItemName: ing.inventoryItemName || '',
          quantity: parseFloat(ing.quantity) || 0,
          unit: ing.unit || '',
          type: ing.type || 'inventory',
          subRecipeId: ing.subRecipeId || null,
        })),
        instructions: menuRecipeFormData.instructions.filter(i => typeof i === 'string' && i.trim()),
        isActive: true,
      };
      // Backend upsert — replaces existing if menuItemId matches
      await apiClient.createRecipe(currentRestaurant.id, saveData);

      // Update recipe map
      setMenuItemRecipes(prev => ({ ...prev, [menuRecipeItem.id]: saveData }));
      setShowMenuRecipeModal(false);
      setSuccessMessage(t('menu.recipeSavedSuccess', { name: menuRecipeItem.name }));
      setTimeout(() => setSuccessMessage(''), 4000);
    } catch (error) {
      console.error('Error saving recipe:', error);
      setMenuRecipeError(error.message || 'Failed to save recipe');
    } finally { setMenuRecipeSaving(false); }
  };

  const handleGenerateRecipe = useCallback(async (item) => {
    if (!currentRestaurant?.id) {
      setError(t('menu.noRestaurantSelected'));
      return;
    }

    // Load inventory items for the modal
    let invItems = [];
    try {
      const invResponse = await apiClient.getInventoryItems(currentRestaurant.id);
      invItems = invResponse.items || invResponse || [];
    } catch (e) { console.warn('Could not load inventory items:', e); }
    setMenuRecipeInventoryItems(invItems);

    const existingRecipe = menuItemRecipes[item.id];
    setMenuRecipeItem(item);

    if (existingRecipe) {
      // Pre-fill form with existing recipe data
      setMenuRecipeFormData({
        name: existingRecipe.name || item.name,
        description: existingRecipe.description || '',
        category: existingRecipe.category || '',
        servings: existingRecipe.servings || 1,
        prepTime: existingRecipe.prepTime || 0,
        cookTime: existingRecipe.cookTime || 0,
        ingredients: (existingRecipe.ingredients || []).map(ing => ({
          inventoryItemId: ing.inventoryItemId || '',
          inventoryItemName: ing.inventoryItemName || '',
          quantity: ing.quantity || 0,
          unit: ing.unit || '',
          type: ing.type || 'inventory',
          subRecipeId: ing.subRecipeId || null,
        })),
        instructions: existingRecipe.instructions?.length > 0 ? existingRecipe.instructions : [''],
        notes: existingRecipe.notes || '',
      });
    } else {
      // New recipe — pre-fill name only
      setMenuRecipeFormData({
        name: item.name, description: '', category: '', servings: 1, prepTime: 0, cookTime: 0,
        ingredients: [{ inventoryItemId: '', inventoryItemName: '', quantity: 1, unit: '', type: 'inventory', subRecipeId: null }],
        instructions: [''], notes: '',
      });
    }

    setMenuRecipeError(null);
    setShowMenuRecipeModal(true);
  }, [currentRestaurant?.id, menuItemRecipes]);

  const handleItemClick = useCallback((item) => {
    setSelectedItem(item);
    setShowItemModal(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    console.log('Closing modal');
    setShowItemModal(false);
    setSelectedItem(null);
    // Don't trigger any loading states - just close the modal
  }, []);

  const resetForm = () => {
    setFormData({
      name: '',
      description: '',
      price: '',
      costPrice: '',
      category: categories[0]?.id || '',
      subCategory: '',
      kraItemClassCode: '',
      kraTaxBand: '',
      isVeg: true,
      shortCode: '',
      hsnCode: '',
      image: '',
      images: [],
      tempImages: [],
      isAvailable: true,
      stockQuantity: null,
      isStockManaged: false,
      lowStockThreshold: 5,
      availabilitySchedule: null,
      stockUnit: 'pcs',
      soldByWeight: false,
      priceUnit: 'per_kg',
      pluCode: '',
      variants: [],
      customizations: [],
      modifierGroups: [],
      generateRecipe: false, // AI recipe generation is OPT-IN (default off); direct-sale items auto-link 1:1 without it
      spiritCategory: '',
      ingredients: '',
      abv: '',
      servingUnit: '',
      bottleSize: '',
      unit: '',
      weight: '',
      shelfLife: '',
      mfgDate: '',
      expiryDate: '',
      servingSize: '',
      scoopOptions: '',
      pricingRules: {},
      dineInPrice: '',
      takeawayPrice: '',
      deliveryPrice: ''
    });
    setEditingItem(null);
    setShowAddForm(false);
    setShowAdvancedOptions(false);
  };

  const getSpiceLevel = (level) => {
    switch(level) {
      case 'mild': return { icon: '🌶️', color: '#10B981', label: t('menu.spiceMild') };
      case 'medium': return { icon: '🌶️🌶️', color: '#F59E0B', label: t('menu.spiceMedium') };
      case 'hot': return { icon: '🌶️🌶️🌶️', color: '#EF4444', label: t('menu.spiceHot') };
      default: return { icon: '🌶️', color: '#10B981', label: t('menu.spiceMild') };
    }
  };

  const getCategoryEmoji = useCallback((category) => {
    return categoryMap.get(category)?.emoji || '🍽️';
  }, [categoryMap]);

  const handleAddNewCategory = (category) => {
    setCategories(prev => [...prev, category]);
    setFormData(prev => ({ ...prev, category: category.id }));
  };

  const handleCategoryUpdated = (updatedCategory) => {
    setCategories(prev => prev.map(cat => 
      cat.id === updatedCategory.id ? updatedCategory : cat
    ));
  };

  const handleCategoryDeleted = (categoryId) => {
    setCategories(prev => prev.filter(cat => cat.id !== categoryId));
    // If the deleted category was selected, clear selection
    if (formData.category === categoryId) {
      setFormData(prev => ({ ...prev, category: '' }));
    }
  };

  const toggleCategoryCollapse = (categoryId) => {
    setCollapsedCategories(prev => ({
      ...prev,
      [categoryId]: !prev[categoryId]
    }));
  };

  // Image upload handlers
  const handleImagesUploaded = async (files) => {
    if (!isOnline) { setError('You are offline. Go online to upload images.'); return; }
    console.log('🖼️ Uploading images for item:', {
      editingItem: !!editingItem,
      itemId: editingItem?.id,
      itemName: editingItem?.name || formData.name,
      hasId: !!editingItem?.id,
      idType: typeof editingItem?.id
    });

    setUploadingImages(true);
    try {
      // For new items (not yet saved), we'll store the files temporarily
      // and upload them when the menu item is saved
      if (!editingItem) {
        // Store files in form data for later upload
        const tempImages = files.map(file => ({
          file: file,
          name: file.name,
          size: file.size,
          type: file.type,
          tempId: Date.now() + Math.random() // Temporary ID
        }));
        
        setFormData(prev => ({
          ...prev,
          tempImages: [...(prev.tempImages || []), ...tempImages]
        }));
        
        console.log('✅ Files stored temporarily for later upload:', tempImages.length);
        return;
      }

      // For existing items, use the existing API
      const response = await apiClient.uploadMenuItemImages(editingItem.id, files, currentRestaurant?.id);
      
      if (response.success) {
        // Update form data with new images
        setFormData(prev => ({
          ...prev,
          images: [...prev.images, ...response.images]
        }));
        
        // Update menu items list
        const newImages = [...(editingItem.images || []), ...response.images];
        setMenuItems(items => items.map(item =>
          item.id === editingItem.id
            ? { ...item, images: newImages }
            : item
        ));

        // Update dashboard cache so images persist on refresh
        updateMenuItemInAllCaches(currentRestaurant?.id, editingItem.id, { images: newImages }).catch(() => {});
      }
    } catch (error) {
      console.error('❌ Error uploading images:', error);
      setError(t('menu.failedUploadImages', { error: error.message || error }));
    } finally {
      setUploadingImages(false);
    }
  };

  const handleImageDeleted = async (imageIndex) => {
    try {
      // Check if it's a temporary image
      const existingImagesCount = (formData.images || []).length;
      
      if (imageIndex >= existingImagesCount) {
        // It's a temporary image
        const tempIndex = imageIndex - existingImagesCount;
        setFormData(prev => ({
          ...prev,
          tempImages: prev.tempImages.filter((_, index) => index !== tempIndex)
        }));
        return;
      }

      // For new items (not yet saved), just remove from form data
      if (!editingItem) {
        setFormData(prev => ({
          ...prev,
          images: prev.images.filter((_, index) => index !== imageIndex)
        }));
        return;
      }

      // For existing items, call the API to delete
      const response = await apiClient.deleteMenuItemImage(editingItem.id, imageIndex, currentRestaurant?.id);
      
      if (response.success) {
        // Update form data
        setFormData(prev => ({
          ...prev,
          images: prev.images.filter((_, index) => index !== imageIndex)
        }));
        
        // Update menu items list
        const remainingImages = (editingItem.images || []).filter((_, index) => index !== imageIndex);
        setMenuItems(items => items.map(item =>
          item.id === editingItem.id
            ? { ...item, images: remainingImages }
            : item
        ));

        // Update dashboard cache so deletion persists on refresh
        updateMenuItemInAllCaches(currentRestaurant?.id, editingItem.id, { images: remainingImages }).catch(() => {});
      }
    } catch (error) {
      console.error('Error deleting image:', error);
      setError(t('menu.failedDeleteImage'));
    }
  };


  const handleMenuItemsAdded = async () => {
    // Reload menu data when new items are added (including categories)
    if (currentRestaurant) {
      await loadMenuData(currentRestaurant.id, false); // Force fresh fetch to get new categories
      // Clear hasDefaultMenu so the "Sample Menu" banner hides immediately
      setCurrentRestaurant(prev => prev ? { ...prev, hasDefaultMenu: false } : prev);
    }
  };

  // Photo capture handlers
  const handleCameraCapture = () => {
    console.log('📷 Camera capture clicked - opening photo capture modal');
    setPhotoError(''); // Clear any previous errors
    setPhotoSuccess(false);
    setShowPhotoCapture(true);
  };

  const handleTakePhoto = () => {
    console.log('📷 Take photo clicked - opening camera/gallery directly');
    setPhotoError(''); // Clear any previous errors
    cameraInputRef.current?.click();
  };

  const handlePhotoUpload = async (event) => {
    if (!isOnline) { setError('You are offline. Go online to upload.'); return; }
    const files = Array.from(event.target.files);
    if (files.length === 0) return;

        const maxFileSize = 100 * 1024 * 1024; // up to 100 MB (the server's limit) — checked here so nothing too big is sent
        const supportedTypes = [
          'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff',
          'application/pdf',
          'text/csv', 'application/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain',
          'application/octet-stream' // For live photos and unknown types
        ];
        
        let errors = [];
        let validFiles = [];
        
        files.forEach((file) => {
          // More lenient validation - accept any file type but warn about unsupported ones
          const isSupportedType = supportedTypes.some(type => 
            file.type.includes(type.split('/')[1]) || 
            file.type === type ||
            file.type.startsWith('image/') || // Accept any image type
            file.type.includes('pdf') || // Accept any PDF variant
            file.type.includes('csv') || // Accept any CSV variant
            file.type.includes('excel') || // Accept any Excel variant
            file.type.includes('document') || // Accept any document variant
            file.type.includes('text') // Accept any text variant
          );
          
          if (!isSupportedType) {
            console.log(`⚠️ Unsupported file type: ${file.type} for ${file.name}, but will attempt extraction anyway`);
            // Don't reject the file, just log a warning
          }
          
          if (file.size > maxFileSize) {
            errors.push(t('menu.fileTooLarge', { fileName: file.name, size: Math.round(file.size / (1024 * 1024)) }));
            return;
          }
          
          if (file.size === 0) {
            errors.push(t('menu.emptyFile', { fileName: file.name }));
            return;
          }
          
          validFiles.push(file);
        });
    
    if (errors.length > 0) {
      setPhotoError(errors.join(' '));
      return;
    }

    if (validFiles.length === 0) return;

    try {
      setPhotoUploading(true);
      setPhotoError('');
      setPhotoSuccess(false);

      console.log('📸 Uploading photo files:', validFiles.length);

      const response = await apiClient.uploadMenuFiles(currentRestaurant.id, validFiles);
      
      if (response.success) {
        console.log('✅ Photo upload successful:', response);
        
        // Process extraction results
        if (response.data && response.data.length > 0) {
          const allMenuItems = response.data.flatMap(menu => menu.menuItems);
          const extractionResults = response.data;
          
          // Check extraction status for each file
          const noMenuDataFiles = extractionResults.filter(result => result.extractionStatus === 'no_menu_data');
          const failedFiles = extractionResults.filter(result => result.extractionStatus === 'failed');
          const successfulFiles = extractionResults.filter(result => result.extractionStatus === 'success');
          
          if (allMenuItems.length > 0) {
            const toId = (s) => (s && String(s).trim()) ? String(s).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') || 'other' : 'other';
            const normalized = allMenuItems.map(it => ({ ...it, category: toId(it.category) }));
            setMenuItems(prev => [...prev, ...normalized]);
            
            // Save extracted categories to backend immediately so they persist
            const fromExtraction = response.extractedCategories || [];
            if (fromExtraction.length > 0 && currentRestaurant?.id) {
              try {
                // Save each new category to backend
                const existingIds = new Set(categories.map(c => (c.id || '').toLowerCase()));
                for (const c of fromExtraction) {
                  const name = (c && c.name) ? String(c.name).trim() : '';
                  if (!name) continue;
                  const id = toId(name);
                  if (id && id !== 'other' && !existingIds.has(id)) {
                    try {
                      await apiClient.createCategory(currentRestaurant.id, { name, emoji: '🍽️', description: '' });
                      existingIds.add(id); // Track so we don't try to create duplicate
                      console.log('✅ Saved new category to backend:', id, name);
                    } catch (catError) {
                      // Category might already exist, ignore error
                      console.log('Category might already exist:', id, catError.message);
                    }
                  }
                }
                // Refresh categories from backend to get the saved ones
                const categoriesResponse = await apiClient.getCategories(currentRestaurant.id);
                if (categoriesResponse.categories) {
                  setCategories(categoriesResponse.categories);
                }
              } catch (error) {
                console.error('Error saving categories to backend:', error);
                // Still merge to local state so UI works
                setCategories(prev => {
                  const seen = new Set(prev.map(c => (c.id || '').toLowerCase()));
                  const next = [...prev];
                  for (const c of fromExtraction) {
                    const name = (c && c.name) ? String(c.name).trim() : '';
                    if (!name) continue;
                    const id = toId(name);
                    if (id && id !== 'other' && !seen.has(id)) { seen.add(id); next.push({ id, name, emoji: '🍽️' }); }
                  }
                  return next;
                });
              }
            }
            console.log('📋 Menu items added from photo:', allMenuItems.length);
            
            // Create detailed success message
            let successMessage = `✅ ${allMenuItems.length} menu items extracted successfully!`;
            
            if (successfulFiles.length > 0) {
              successMessage += `\n📄 Files processed: ${successfulFiles.map(f => f.file).join(', ')}`;
            }
            
            if (noMenuDataFiles.length > 0) {
              successMessage += `\n⚠️ No menu data found in: ${noMenuDataFiles.map(f => f.file).join(', ')}`;
            }
            
            if (failedFiles.length > 0) {
              successMessage += `\n❌ Failed to process: ${failedFiles.map(f => f.file).join(', ')}`;
            }
            
            setPhotoSuccess(true);
            console.log('📋 Success message:', successMessage);
          } else {
            // No menu items found
            let errorMessage = t('menu.noMenuDataFound');

            if (noMenuDataFiles.length > 0) {
              errorMessage += `${t('menu.filesNoMenuData')}${noMenuDataFiles.map(f => `• ${f.file}: ${f.message}`).join('\n')}\n\n`;
            }

            if (failedFiles.length > 0) {
              errorMessage += `${t('menu.filesFailedProcess')}${failedFiles.map(f => `• ${f.file}: ${f.message}`).join('\n')}\n\n`;
            }

            errorMessage += t('menu.uploadSuggestions');
            
            setPhotoError(errorMessage);
            return;
          }
        } else {
          setPhotoError(t('menu.noFilesProcessed'));
          return;
        }
        
        // Reset camera input
        if (cameraInputRef.current) {
          cameraInputRef.current.value = '';
        }
        
        // Auto-close after success
        setTimeout(() => {
          setShowPhotoCapture(false);
          setPhotoSuccess(false);
        }, 3000); // Longer timeout to read the detailed message
      } else {
        setPhotoError(response.error || t('menu.photoUploadFailed'));
      }
    } catch (error) {
      console.error('Photo upload error:', error);
      setPhotoError(error.message || t('menu.photoUploadFailed'));
    } finally {
      setPhotoUploading(false);
    }
  };

  // Don't show loading spinner - just show data if available
  // Only show empty state if we have no data AND we're not loading

  return (
    <div 
      className={`page-transition ${isLoading ? 'loading' : ''}`}
      style={{ 
      minHeight: '100vh', 
      backgroundColor: '#ffffff',
      position: 'relative',
      overflow: 'auto'
    }}>
      {/* Top Operation Loader */}
      {operationLoading && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 10002,
          background: 'linear-gradient(90deg, #ef4444, #dc2626)',
          height: '3px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <div style={{
            width: '100%',
            height: '100%',
            background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)',
            animation: 'shimmer 1.5s infinite'
          }}></div>
        </div>
      )}

      <style jsx>{`
        @keyframes float {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-10px) rotate(5deg); }
        }
        @keyframes shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
      `}</style>
      <div style={{
        width: '100%',
        padding: isMobileEmbed ? '8px' : '14px',
        position: 'relative',
        paddingBottom: '40px'
      }}>
        {/* Header - Sticky */}
        <div style={{
          position: 'sticky',
          top: 0,
          zIndex: 100,
          backgroundColor: '#ffffff',
          marginLeft: isMobileEmbed ? '-8px' : '-14px',
          marginRight: isMobileEmbed ? '-8px' : '-14px',
          padding: isMobileEmbed ? '8px 8px 0 8px' : '12px 14px 0 14px',
          marginBottom: isMobileEmbed ? '8px' : '14px'
        }}>
          {/* Title row */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: isMobileEmbed ? '6px' : '10px', paddingLeft: isMobile && !isMobileEmbed ? '48px' : '0' }}>
            <div>
              <h1 style={{ fontSize: isMobileEmbed ? '15px' : '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>
                {t('menu.title')}
              </h1>
              <p style={{ fontSize: isMobileEmbed ? '10px' : '11px', color: '#9ca3af', margin: '2px 0 0 0' }}>
                {filteredItems.length} {t('common.items')}
                {currentRestaurant?.name ? ` · ${currentRestaurant.name}` : ''}
              </p>
            </div>
            {/* Primary CTA */}
            {canAddMenuItem && (
            <button
              onClick={() => setShowAddForm(true)}
              style={{
                padding: isMobileEmbed ? '6px 10px' : '8px 14px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: 'white',
                border: 'none',
                borderRadius: isMobileEmbed ? '8px' : '10px',
                fontWeight: '600',
                fontSize: isMobileEmbed ? '11px' : '13px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: isMobileEmbed ? '4px' : '6px',
                boxShadow: '0 4px 14px rgba(239,68,68,0.3)',
                transition: 'all 0.2s',
                whiteSpace: 'nowrap',
                flexShrink: 0
              }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 6px 20px rgba(239,68,68,0.4)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 14px rgba(239,68,68,0.3)'; }}
            >
              <FaPlus size={isMobileEmbed ? 9 : 11} /> {btype.add}
            </button>
            )}
          </div>

          {/* Action pills row */}
          <div style={{ display: 'flex', gap: isMobileEmbed ? '6px' : '10px', flexWrap: 'wrap', marginBottom: isMobileEmbed ? '8px' : '16px' }}>
            {[
              { icon: <FaCloudUploadAlt size={isMobileEmbed ? 11 : 16} />, label: t('menu.upload'), onClick: () => setShowBulkUpload(true), bg: '#fef2f2', color: '#dc2626', hoverBg: '#fee2e2', border: '#fecaca' },
              { icon: <FaFileExport size={isMobileEmbed ? 11 : 16} />, label: 'Export', onClick: () => setShowExportModal(true), bg: '#f0fdf4', color: '#15803d', hoverBg: '#dcfce7', border: '#a7f3d0' },
              { icon: <FaTags size={isMobileEmbed ? 11 : 16} />, label: 'Modifiers', onClick: () => setShowBulkModifier(true), bg: '#faf5ff', color: '#7c3aed', hoverBg: '#f3e8ff', border: '#e9d5ff' },
              { icon: <FaCamera size={isMobileEmbed ? 11 : 16} />, label: t('menu.photo'), onClick: handleCameraCapture, bg: '#fffbeb', color: '#d97706', hoverBg: '#fef3c7', border: '#fde68a' },
              { icon: <FaQrcode size={isMobileEmbed ? 11 : 16} />, label: t('menu.qrCode'), onClick: () => setShowQRCodeModal(true), bg: '#ecfdf5', color: '#059669', hoverBg: '#d1fae5', border: '#a7f3d0' },
              ...((canEditMenuItem || canMarkOutOfStock) && currentRestaurant?.id ? [{ icon: <span aria-hidden style={{ fontSize: isMobileEmbed ? 11 : 15 }}>🏷️</span>, label: "Today's prices", onClick: () => setShowTodaysPrices(true), bg: '#fef2f2', color: '#b91c1c', hoverBg: '#fee2e2', border: '#fecaca' }] : []),
              ...(canTodaySpecial && currentRestaurant?.id ? [{ icon: <span aria-hidden style={{ fontSize: isMobileEmbed ? 11 : 15 }}>🐟</span>, label: "Today's special", onClick: () => setShowTodaySpecial(true), bg: '#fff7ed', color: '#c2410c', hoverBg: '#ffedd5', border: '#fed7aa' }] : []),
              { icon: <FaEye size={isMobileEmbed ? 11 : 16} />, label: t('menu.customize'), onClick: () => { const rid = currentRestaurant?.id || localStorage.getItem('restaurantId'); const p = `/menu/customize${rid ? `?restaurant=${rid}` : ''}`; router.push(isMobileEmbed ? `/mobile${p}` : p); }, bg: '#eff6ff', color: '#2563eb', hoverBg: '#dbeafe', border: '#bfdbfe' },
              ...(isOwnerOrAdmin ? [{ icon: <FaImage size={isMobileEmbed ? 11 : 16} />, label: globalHideImages ? 'Show Images' : 'Hide Images', onClick: async () => { const newVal = !globalHideImages; try { await apiClient.updateRestaurant(currentRestaurant.id, { posSettings: { hideMenuImages: newVal } }); setCurrentRestaurant(prev => ({ ...prev, posSettings: { ...prev?.posSettings, hideMenuImages: newVal } })); } catch (e) { console.error('Failed to toggle images:', e); } }, bg: globalHideImages ? '#fef2f2' : '#f0fdf4', color: globalHideImages ? '#dc2626' : '#059669', hoverBg: globalHideImages ? '#fee2e2' : '#dcfce7', border: globalHideImages ? '#fecaca' : '#a7f3d0' }] : []),
            ].map((action, i) => (
              <button
                key={i}
                onClick={action.onClick}
                style={{
                  padding: isMobileEmbed ? '5px 10px' : '10px 18px',
                  backgroundColor: action.bg,
                  color: action.color,
                  border: `1px solid ${action.border}`,
                  borderRadius: isMobileEmbed ? '8px' : '10px',
                  fontWeight: isMobileEmbed ? '600' : '700',
                  fontSize: isMobileEmbed ? '11px' : '14px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: isMobileEmbed ? '4px' : '7px',
                  transition: 'all 0.2s',
                  whiteSpace: 'nowrap'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = action.hoverBg; e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = action.bg; e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = 'none'; }}
              >
                {action.icon} {action.label}
              </button>
            ))}
            {/* Deleted items → view + restore (menu edit permission; the server checks it too) */}
            {canEditMenuItem && currentRestaurant?.id && (
              <button
                onClick={() => setShowHiddenItems(true)}
                style={{
                  padding: isMobileEmbed ? '4px 8px' : '6px 12px',
                  backgroundColor: '#f8fafc',
                  color: '#475569',
                  border: 'none',
                  borderRadius: isMobileEmbed ? '6px' : '8px',
                  fontWeight: '600',
                  fontSize: isMobileEmbed ? '10px' : '12px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: isMobileEmbed ? '3px' : '5px',
                  transition: 'all 0.2s',
                  whiteSpace: 'nowrap'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#f1f5f9'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#f8fafc'; e.currentTarget.style.transform = 'translateY(0)'; }}
              >
                <FaUndo size={isMobileEmbed ? 9 : 11} /> Deleted items
              </button>
            )}
            {/* Wiping the whole menu: owner / admin only (the server enforces the same). */}
            {['owner', 'co-owner', 'admin'].includes(String(menuUserData.role || '').toLowerCase()) && menuItems.filter(item => item.status !== 'deleted').length > 0 && (
              <button
                onClick={handleBulkDeleteClick}
                disabled={operationLoading}
                style={{
                  padding: isMobileEmbed ? '4px 8px' : '6px 12px',
                  backgroundColor: '#fef2f2',
                  color: '#ef4444',
                  border: 'none',
                  borderRadius: isMobileEmbed ? '6px' : '8px',
                  fontWeight: '600',
                  fontSize: isMobileEmbed ? '10px' : '12px',
                  cursor: operationLoading ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: isMobileEmbed ? '3px' : '5px',
                  transition: 'all 0.2s',
                  opacity: operationLoading ? 0.5 : 1,
                  whiteSpace: 'nowrap'
                }}
                onMouseEnter={(e) => { if (!operationLoading) { e.currentTarget.style.backgroundColor = '#fee2e2'; e.currentTarget.style.transform = 'translateY(-1px)'; } }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#fef2f2'; e.currentTarget.style.transform = 'translateY(0)'; }}
              >
                <FaTrash size={isMobileEmbed ? 9 : 11} /> {t('menu.deleteAll')}
              </button>
            )}
          </div>

        {/* Search + Filters */}
        <div style={{
          display: 'flex',
          gap: isMobileEmbed ? '6px' : '10px',
          alignItems: 'center',
          paddingBottom: isMobileEmbed ? '8px' : '16px',
          borderBottom: '1px solid #f3f4f6',
          flexWrap: 'wrap'
        }}>
          {/* Search */}
          <div style={{
            position: 'relative',
            width: isMobileEmbed ? '100%' : '260px',
            flexShrink: 0
          }}>
            <FaSearch style={{
              position: 'absolute',
              left: isMobileEmbed ? '10px' : '14px',
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#ef4444',
              fontSize: isMobileEmbed ? '11px' : '13px'
            }} />
            <input
              type="text"
              placeholder={t('menu.searchPlaceholder')}
              value={displaySearch}
              onChange={(e) => {
                const val = e.target.value;
                setDisplaySearch(val);
                clearTimeout(searchDebounceRef.current);
                searchDebounceRef.current = setTimeout(() => setSearchTerm(val), 300);
              }}
              style={{
                width: '100%',
                padding: isMobileEmbed ? '7px 10px 7px 28px' : '9px 14px 9px 36px',
                border: '1.5px solid #e5e7eb',
                borderRadius: isMobileEmbed ? '8px' : '10px',
                fontSize: isMobileEmbed ? '11px' : '13px',
                backgroundColor: '#fff',
                transition: 'all 0.2s ease',
                outline: 'none',
                color: '#1f2937',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = '#ef4444';
                e.target.style.boxShadow = '0 0 0 3px rgba(239, 68, 68, 0.1)';
              }}
              onBlur={(e) => {
                e.target.style.borderColor = '#e5e7eb';
                e.target.style.boxShadow = '0 1px 3px rgba(0,0,0,0.04)';
              }}
            />
          </div>

          {/* Filters */}
          <CustomDropdown
            value={selectedVegFilter}
            onChange={setSelectedVegFilter}
            options={[
              { value: 'all', label: t('menu.allTypes') },
              { value: 'veg', label: t('menu.veg') },
              { value: 'non-veg', label: t('menu.nonVeg') }
            ]}
            placeholder={t('menu.allTypes')}
          />

          <CustomDropdown
            value={selectedCategory}
            onChange={setSelectedCategory}
            options={[
              { value: 'all', label: t('menu.allCategories') },
              ...(() => {
                const topLevel = categories.filter(c => !c.parentId);
                const childOf = (pid) => categories.filter(c => c.parentId === pid);
                const ordered = [];
                topLevel.forEach(p => {
                  ordered.push({ value: p.id, label: capitalizeFirst(p.name) });
                  childOf(p.id).forEach(ch => {
                    ordered.push({ value: ch.id, label: `  › ${capitalizeFirst(ch.name)}` });
                    childOf(ch.id).forEach(gc => ordered.push({ value: gc.id, label: `    › ${capitalizeFirst(gc.name)}` }));
                  });
                });
                categories.forEach(c => { if (c.parentId && !categories.find(p => p.id === c.parentId) && !ordered.find(o => o.value === c.id)) ordered.push({ value: c.id, label: capitalizeFirst(c.name) }); });
                return ordered;
              })()
            ]}
            placeholder={t('menu.allCategories')}
          />

          {hasWeightItems && (
            <CustomDropdown
              value={selectedWeightFilter}
              onChange={setSelectedWeightFilter}
              options={[
                { value: 'all', label: 'All Items' },
                { value: 'weight', label: 'Sold by Weight' }
              ]}
              placeholder="All Items"
            />
          )}

          {/* Spacer */}
          <div style={{ flex: 1 }} />

          {/* Barcodes Button */}
          <button
            onClick={() => setShowBarcodeTab(!showBarcodeTab)}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px',
              padding: '6px 12px', borderRadius: '20px',
              border: showBarcodeTab ? '2px solid #1e293b' : '1px solid #e5e7eb',
              backgroundColor: showBarcodeTab ? '#f0fdf4' : '#fff',
              color: showBarcodeTab ? '#1e293b' : '#6b7280',
              fontSize: '12px', fontWeight: '600',
              cursor: 'pointer', flexShrink: 0,
              transition: 'all 0.2s ease',
            }}
          >
            <FaBarcode size={12} />
            {t('Barcodes')}
          </button>

          {/* View Toggle */}
          <div style={{
            display: 'flex',
            backgroundColor: '#f3f4f6',
            borderRadius: '20px',
            padding: '3px',
            flexShrink: 0
          }}>
            <button
              onClick={() => setViewMode('grid')}
              style={{
                padding: '6px 8px',
                borderRadius: '16px',
                border: 'none',
                backgroundColor: viewMode === 'grid' ? '#ef4444' : 'transparent',
                color: viewMode === 'grid' ? 'white' : '#9ca3af',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center'
              }}
            >
              <FaTh size={12} />
            </button>
            <button
              onClick={() => setViewMode('list')}
              style={{
                padding: '6px 8px',
                borderRadius: '16px',
                border: 'none',
                backgroundColor: viewMode === 'list' ? '#ef4444' : 'transparent',
                color: viewMode === 'list' ? 'white' : '#9ca3af',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center'
              }}
            >
              <FaList size={12} />
            </button>
          </div>
        </div>
        </div>{/* END Sticky Header */}

        {/* Barcode Tab */}
        {showBarcodeTab && (
          <BarcodeTab
            items={menuItems}
            restaurantId={currentRestaurant?.id}
            onUpdateItem={(itemId, updates) => {
              // Update local state when barcode is saved
              setMenuItems(prev => prev.map(item =>
                item.id === itemId ? { ...item, ...updates } : item
              ));
            }}
          />
        )}

        {/* Offline Banner */}
        {!showBarcodeTab && <OfflineBanner />}

        {/* Error Message */}
        {!showBarcodeTab && error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6 flex items-center gap-2">
            <FaExclamationTriangle size={16} />
            {error}
          </div>
        )}

        {/* Success Toast */}
        {successMessage && (
          <div style={{
            position: 'fixed', top: '24px', right: '24px', zIndex: 10002,
            display: 'flex', alignItems: 'center', gap: '10px',
            padding: '12px 20px', borderRadius: '12px',
            background: 'linear-gradient(135deg, #10b981, #059669)',
            color: 'white', fontSize: '14px', fontWeight: 600,
            boxShadow: '0 8px 30px rgba(16,185,129,0.3)',
            animation: 'slideInRight 0.3s ease-out'
          }}>
            <FaCheckCircle size={16} />
            {successMessage}
          </div>
        )}

        {/* Menu Items Grid */}

        {/* Loading State */}
        {(loading || !hasInitialData || operationLoading) && menuItems.length === 0 ? (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '80px 20px',
            background: 'linear-gradient(135deg, rgb(255 246 241) 0%, rgb(254 245 242) 50%, rgb(255 244 243) 100%)',
            borderRadius: '24px',
            border: '1px solid rgba(239, 68, 68, 0.1)'
          }}>
            <div style={{
              width: '80px',
              height: '80px',
              backgroundColor: '#fef2f2',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '24px'
            }}>
              <FaSpinner size={32} style={{ color: '#ef4444', animation: 'spin 1s linear infinite' }} />
            </div>
            <h3 style={{
              fontSize: '24px',
              fontWeight: 'bold',
              color: '#374151',
              marginBottom: '8px'
            }}>
              {t('menu.loadingMenu')}
            </h3>
            <p style={{ color: '#6b7280', fontSize: '16px' }}>
              {t('menu.loadingMenuDesc')}
            </p>
          </div>
        ) : filteredItems.length > 0 ? (
          <div style={{ position: 'relative' }}>
            {/* Demo Menu Banner */}
            {currentRestaurant?.hasDefaultMenu && (
              <div style={{
                background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 50%, #fcd34d 100%)',
                borderRadius: '16px',
                padding: '24px 28px',
                marginBottom: '24px',
                border: '1px solid #f59e0b',
                display: 'flex',
                alignItems: 'center',
                gap: '20px',
                flexWrap: 'wrap',
              }}>
                <div style={{ flex: 1, minWidth: '240px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                    <span style={{ fontSize: '24px' }}>🍽️</span>
                    <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '700', color: '#92400e' }}>
                      {t('menu.sampleMenu')}
                    </h3>
                  </div>
                  <p style={{ margin: 0, fontSize: '14px', color: '#78350f', lineHeight: '1.5' }}>
                    {t('menu.sampleMenuDesc')}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '10px', flexShrink: 0 }}>
                  <button
                    onClick={() => setShowBulkUpload(true)}
                    style={{
                      padding: '10px 20px',
                      backgroundColor: '#f59e0b',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '600',
                      fontSize: '14px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      transition: 'all 0.2s',
                    }}
                    onMouseOver={(e) => e.target.style.backgroundColor = '#d97706'}
                    onMouseOut={(e) => e.target.style.backgroundColor = '#f59e0b'}
                  >
                    <FaCloudUploadAlt size={14} />
                    {t('menu.uploadMenuAI')}
                  </button>
                  {canAddMenuItem && (
                  <button
                    onClick={() => setShowAddForm(true)}
                    style={{
                      padding: '10px 20px',
                      backgroundColor: '#fff',
                      color: '#92400e',
                      border: '2px solid #f59e0b',
                      borderRadius: '10px',
                      fontWeight: '600',
                      fontSize: '14px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      transition: 'all 0.2s',
                    }}
                    onMouseOver={(e) => e.target.style.backgroundColor = '#fffbeb'}
                    onMouseOut={(e) => e.target.style.backgroundColor = '#fff'}
                  >
                    <FaPlus size={12} />
                    {t('menu.addManually')}
                  </button>
                  )}
                </div>
              </div>
            )}
            {/* Operation Loading Overlay */}
            {operationLoading && (
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(255, 255, 255, 0.8)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 10,
                borderRadius: '16px'
              }}>
                <FaSpinner size={40} style={{ color: '#ef4444', animation: 'spin 1s linear infinite', marginBottom: '16px' }} />
                <p style={{ color: '#374151', fontWeight: '600', fontSize: '16px' }}>{t('menu.processing')}</p>
              </div>
            )}
            {/* Category drill-down: breadcrumb + Back (nested-category menus only) */}
            {menuHasSubcats && selectedCategory !== 'all' && (() => {
              const upTarget = menuPath.length >= 2 ? _idOf(menuPath[menuPath.length - 2].id) : 'all';
              const segs = [<span key="mcrumb-all" onClick={() => setSelectedCategory('all')} style={{ fontSize: '12px', color: '#9ca3af', cursor: 'pointer' }}>{t('menu.allCategories') || 'All Categories'}</span>];
              menuPath.forEach((n, i) => {
                const isLast = i === menuPath.length - 1;
                segs.push(<span key={`msep-${i}`} style={{ color: '#d1d5db', fontSize: '12px' }}>›</span>);
                segs.push(<span key={`mc-${n.id}`} onClick={() => { if (!isLast) setSelectedCategory(_idOf(n.id)); }} style={{ fontSize: '13px', fontWeight: isLast ? 700 : 600, color: isLast ? '#1f2937' : '#ef4444', cursor: isLast ? 'default' : 'pointer' }}>{capitalizeFirst(n.name)}</span>);
              });
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
                  <button onClick={() => setSelectedCategory(upTarget)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 15px 7px 12px', borderRadius: '999px', border: '1.5px solid #fecaca', background: 'linear-gradient(135deg, #fff, #fef2f2)', color: '#ef4444', fontSize: '13px', fontWeight: 700, cursor: 'pointer', boxShadow: '0 2px 6px rgba(239,68,68,0.12)', flexShrink: 0 }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)'; e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = '#ef4444'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'linear-gradient(135deg, #fff, #fef2f2)'; e.currentTarget.style.color = '#ef4444'; e.currentTarget.style.borderColor = '#fecaca'; }}
                  >
                    <span style={{ fontSize: '18px', fontWeight: 800, lineHeight: 1 }}>‹</span> {t('common.back') || 'Back'}
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>{segs}</div>
                </div>
              );
            })()}
            {arrangeModal()}
            {/* Arrange button — opens the dnd-kit reorder modal for the CURRENT level's categories + items.
                Shown for flat menus too (when there are >1 direct items but no sub-folders). */}
            {((menuFolders.length > 1 || menuDirectItems.length > 1) && isOwnerOrAdmin) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <button type="button" onClick={enterArrange}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '9px', border: '1px solid #d1d5db', background: '#fff', color: '#374151', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
                  ⇅ Arrange
                </button>
              </div>
            )}
            {/* Category folder tiles (drill-down) */}
            {menuFolders.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(auto-fill, minmax(150px, 1fr))' : 'repeat(auto-fill, minmax(200px, 1fr))', gap: isMobile ? '12px' : '16px', marginBottom: menuDirectItems.length ? '22px' : '0' }}>
                {menuFolders.map(renderMenuFolder)}
              </div>
            )}
            {viewMode === 'grid' ? (
            <div style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fill, minmax(215px, 1fr))',
              gap: isMobile ? '10px' : '14px',
              padding: '0'
            }}>
              {menuDirectItems.map((item) => (
                  <MenuItemCard
                  key={item.id}
                  item={item}
                  categoryMap={categoryMap}
                  onEdit={canEditMenuItem ? handleEdit : undefined}
                  onDelete={canDeleteMenuItem ? handleDelete : undefined}
                  onToggleAvailability={canMarkOutOfStock ? handleToggleAvailability : undefined}
                  onToggleFavorite={handleToggleFavorite}
                  onGenerateRecipe={canAddMenuItem ? handleGenerateRecipe : undefined}
                  generatingRecipeFor={generatingRecipeFor}
                  hasRecipe={!!menuItemRecipes[item.id]}
                  getCategoryEmoji={getCategoryEmoji}
                  onItemClick={handleItemClick}
                  multiPricingEnabled={multiPricingEnabled}
                  activePricingRules={activePricingRules}
                  formatCurrency={formatCurrency}
                  taxInclusiveGlobal={currentRestaurant?.taxSettings?.taxInclusivePricing}
                  taxLabel={currentRestaurant?.currencySettings?.taxLabel || 'Tax'}
                  compact={isMobile}
                  scaleBarcodeFlag={currentRestaurant?.posSettings?.scaleBarcodeFlag}
                  scalePluDigits={currentRestaurant?.posSettings?.scalePluDigits}
                  globalHideImages={globalHideImages}
                  onToggleHideImage={isOwnerOrAdmin ? handleToggleHideImage : undefined}
                />
              ))}
            </div>
          ) : (
            <div style={{
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              border: '1px solid #e5e7eb',
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
            }}>
              {/* Table Header */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: '40px 1fr 120px 100px 140px',
                padding: '10px 20px',
                backgroundColor: '#f8fafc',
                borderBottom: '2px solid #e5e7eb',
                gap: '12px',
                alignItems: 'center'
              }}>
                <span style={{ fontSize: '11px', fontWeight: '600', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('menu.hashCol')}</span>
                <span style={{ fontSize: '11px', fontWeight: '600', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('menu.itemCol')}</span>
                <span style={{ fontSize: '11px', fontWeight: '600', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('menu.categoryCol')}</span>
                <span style={{ fontSize: '11px', fontWeight: '600', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>{t('menu.priceCol')}</span>
                <span style={{ fontSize: '11px', fontWeight: '600', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>{t('menu.actionsCol')}</span>
              </div>
              {/* Table Rows */}
              {menuDirectItems.map((item, index) => {
                const category = categoryMap.get(item.category);
                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '40px 1fr 120px 100px 140px',
                      padding: '12px 20px',
                      gap: '12px',
                      alignItems: 'center',
                      borderBottom: '1px solid #f1f5f9',
                      backgroundColor: !item.isAvailable ? '#fafafa' : (index % 2 === 0 ? '#ffffff' : '#fcfcfd'),
                      opacity: item.isAvailable ? 1 : 0.55,
                      cursor: 'pointer',
                      transition: 'background-color 0.15s ease'
                    }}
                    onClick={() => handleItemClick(item)}
                    onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#f8fafc'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = !item.isAvailable ? '#fafafa' : (index % 2 === 0 ? '#ffffff' : '#fcfcfd'); }}
                  >
                    {/* # */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <div style={{
                          width: '14px',
                          height: '14px',
                          borderRadius: '3px',
                          border: `2px solid ${item.isVeg ? '#22c55e' : '#ef4444'}`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}>
                          <div style={{
                            width: '6px',
                            height: '6px',
                            backgroundColor: item.isVeg ? '#22c55e' : '#ef4444',
                            borderRadius: item.isVeg ? '1px' : '50%'
                          }} />
                        </div>
                      <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: '500' }}>{index + 1}</span>
                    </div>
                    {/* Item Name */}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          fontSize: '13px',
                          fontWeight: '600',
                          color: '#1e293b',
                          textDecoration: item.isAvailable ? 'none' : 'line-through',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}>
                          {item.name}
                        </span>
                        {item.shortCode && (
                          <span style={{
                            backgroundColor: '#f1f5f9',
                            color: '#64748b',
                            padding: '1px 6px',
                            borderRadius: '4px',
                            fontSize: '10px',
                            fontWeight: '600',
                            flexShrink: 0
                          }}>
                            {item.shortCode}
                          </span>
                        )}
                        {!item.isAvailable && (
                          <span style={{
                            backgroundColor: '#fef2f2',
                            color: '#ef4444',
                            padding: '1px 6px',
                            borderRadius: '4px',
                            fontSize: '10px',
                            fontWeight: '700',
                            flexShrink: 0
                          }}>
                            {t('menu.out')}
                          </span>
                        )}
                        {item.isFavorite && (
                          <FaStar size={10} style={{ color: '#f59e0b', flexShrink: 0 }} />
                        )}
                        {(item.taxInclusive === true || (currentRestaurant?.taxSettings?.taxInclusivePricing && item.taxInclusive !== false)) && (
                          <span style={{
                            backgroundColor: '#dbeafe',
                            color: '#1e40af',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            fontSize: '9px',
                            fontWeight: '600',
                            flexShrink: 0
                          }}>
                            {taxLabel} incl.
                          </span>
                        )}
                      </div>
                    </div>
                    {/* Category */}
                    <span style={{
                      fontSize: '12px',
                      color: '#64748b',
                      fontWeight: '500',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}>
                      {category?.emoji ? `${category.emoji} ` : ''}{category?.name ? capitalizeFirst(category.name) : '—'}
                    </span>
                    {/* Price */}
                    <div style={{ textAlign: 'right' }}>
                      <span style={{
                        fontSize: '13px',
                        fontWeight: '700',
                        color: '#0f172a',
                        fontVariantNumeric: 'tabular-nums'
                      }}>
                        {formatCurrency(item.price)}
                      </span>
                      {multiPricingEnabled && activePricingRules?.length > 0 && item.pricingRules && Object.keys(item.pricingRules).length > 0 && (() => {
                        const DN = ['dine-in', 'dine in', 'dinein'];
                        const TN = ['takeaway', 'take away', 'take-away'];
                        const DL = ['delivery'];
                        const chips = activePricingRules
                          .filter(rule => { const n = (rule.name || '').toLowerCase().trim(); return DN.includes(n) || TN.includes(n) || DL.includes(n); })
                          .filter(rule => typeof item.pricingRules[rule.id] === 'number')
                          .map(rule => { const n = (rule.name || '').toLowerCase().trim(); return { icon: DN.includes(n) ? '🍽️' : TN.includes(n) ? '🥡' : '🛵', price: item.pricingRules[rule.id], id: rule.id }; });
                        if (chips.length === 0) return null;
                        return (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginTop: '2px', justifyContent: 'flex-end' }}>
                            {chips.map(c => (
                              <span key={c.id} style={{ fontSize: '9px', fontWeight: '600', padding: '1px 4px', borderRadius: '3px', backgroundColor: '#f0fdf4', color: '#166534' }}>
                                {c.icon} {formatCurrency(c.price)}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                    {/* Actions */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '2px',
                      justifyContent: 'center'
                    }}>
                      {[
                        canEditMenuItem && !searchTerm && { icon: <FaChevronUp size={11} />, color: index === 0 ? '#e2e8f0' : '#94a3b8', hoverColor: '#0ea5e9', title: t('menu.moveUp') || 'Move up', disabled: index === 0, handler: (e) => { e.stopPropagation(); if (index !== 0) handleMoveItem(item, 'up'); } },
                        canEditMenuItem && !searchTerm && { icon: <FaChevronDown size={11} />, color: index === menuDirectItems.length - 1 ? '#e2e8f0' : '#94a3b8', hoverColor: '#0ea5e9', title: t('menu.moveDown') || 'Move down', disabled: index === menuDirectItems.length - 1, handler: (e) => { e.stopPropagation(); if (index !== menuDirectItems.length - 1) handleMoveItem(item, 'down'); } },
                        { icon: <FaStar size={11} />, color: item.isFavorite ? '#f59e0b' : '#cbd5e1', hoverColor: '#f59e0b', title: t('menu.favorite'), handler: (e) => { e.stopPropagation(); handleToggleFavorite(item); } },
                        canEditMenuItem && { icon: <FaEdit size={11} />, color: '#94a3b8', hoverColor: '#3b82f6', title: t('menu.edit'), handler: (e) => { e.stopPropagation(); handleEdit(item); } },
                        canAddMenuItem && { icon: generatingRecipeFor === item.id ? <FaSpinner size={11} style={{ animation: 'spin 1s linear infinite' }} /> : menuItemRecipes[item.id] ? <FaCheckCircle size={11} /> : <FaFlask size={11} />, color: menuItemRecipes[item.id] ? '#059669' : '#94a3b8', hoverColor: '#059669', title: generatingRecipeFor === item.id ? t('menu.generating') : menuItemRecipes[item.id] ? t('menu.recipeLinkedAction') : t('menu.generateRecipe'), handler: (e) => { e.stopPropagation(); if (!menuItemRecipes[item.id]) handleGenerateRecipe(item); } },
                        canMarkOutOfStock && { icon: <FaMinus size={11} />, color: '#94a3b8', hoverColor: '#f59e0b', title: item.isAvailable ? t('menu.markUnavailable') : t('menu.markAvailable'), handler: (e) => { e.stopPropagation(); handleToggleAvailability(item); } },
                        canDeleteMenuItem && { icon: <FaTrash size={11} />, color: '#94a3b8', hoverColor: '#ef4444', title: t('menu.delete'), handler: (e) => { e.stopPropagation(); handleDelete(item.id); } },
                      ].filter(Boolean).map((action, i) => (
                        <button
                          key={i}
                          onClick={action.handler}
                          title={action.title}
                          disabled={action.disabled}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: action.disabled ? 'default' : 'pointer',
                            padding: '6px',
                            borderRadius: '6px',
                            color: action.color,
                            transition: 'all 0.15s ease',
                            display: 'flex',
                            alignItems: 'center'
                          }}
                          onMouseEnter={(e) => { if (action.disabled) return; e.currentTarget.style.color = action.hoverColor; e.currentTarget.style.backgroundColor = '#f1f5f9'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = action.color; e.currentTarget.style.backgroundColor = 'transparent'; }}
                        >
                          {action.icon}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {/* Footer */}
              <div style={{
                padding: '10px 20px',
                backgroundColor: '#f8fafc',
                borderTop: '1px solid #e5e7eb',
                fontSize: '12px',
                color: '#94a3b8',
                fontWeight: '500'
              }}>
                {filteredItems.length} {filteredItems.length === 1 ? t('menu.itemSingular') : t('menu.itemPlural')}
              </div>
            </div>
          )}
          </div>
        ) : (menuItems.length > 0 && filteredItems.length === 0) ? (
          // No items match the filter, but we have menu items - don't show empty state
          null
        ) : (hasInitialData && !loading && !operationLoading && menuItems.length === 0) ? (
          <div style={{
            textAlign: 'center',
            padding: '80px 20px',
            background: 'linear-gradient(135deg, rgb(255 246 241) 0%, rgb(254 245 242) 50%, rgb(255 244 243) 100%)',
            borderRadius: '24px',
            border: '1px solid rgba(239, 68, 68, 0.1)',
            position: 'relative',
            overflow: 'hidden'
          }}>
            {/* Background Pattern */}
            <div style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: `
                radial-gradient(circle at 20% 80%, ${btype.accent}11 0%, transparent 50%),
                radial-gradient(circle at 80% 20%, ${btype.accent}11 0%, transparent 50%),
                radial-gradient(circle at 50% 50%, ${btype.accent}08 0%, transparent 70%)
              `,
              zIndex: 0
            }} />

            <div style={{ position: 'relative', zIndex: 1 }}>
              {(searchTerm || selectedCategory !== 'all') ? (
                <>
                  <div style={{
                    width: '80px',
                    height: '80px',
                    backgroundColor: '#f3f4f6',
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 20px auto'
                  }}>
                    <span style={{ fontSize: '32px' }}>🔍</span>
                  </div>
                  <h3 style={{ fontSize: '24px', fontWeight: 'bold', marginBottom: '8px', color: '#374151' }}>
                    {t('menu.noDishesFound')}
                  </h3>
                  <p style={{ color: '#6b7280', marginBottom: '24px', fontSize: '15px' }}>
                    {t('menu.trySearchingElse')}
                  </p>
                  <button
                    onClick={() => { setSearchTerm(''); setDisplaySearch(''); setSelectedCategory('all'); }}
                    style={{
                      padding: '12px 28px',
                      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '15px',
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      boxShadow: '0 4px 15px rgba(239, 68, 68, 0.3)'
                    }}
                  >
                    {t('menu.clearSearch')}
                  </button>
                </>
              ) : (
                <>
                  {/* Icon */}
                  <div style={{
                    width: '90px',
                    height: '90px',
                    background: btype.gradient,
                    borderRadius: '24px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 28px auto',
                    boxShadow: `0 8px 24px ${btype.accent}33`,
                    animation: 'bounce 2s infinite'
                  }}>
                    <span style={{ fontSize: '40px', filter: 'brightness(1.1)' }}>{btype.icon}</span>
                  </div>

                  {/* Title */}
                  <h3 style={{
                    fontSize: '30px',
                    fontWeight: '800',
                    marginBottom: '12px',
                    background: btype.gradient,
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    backgroundClip: 'text'
                  }}>
                    {btype.empty}
                  </h3>

                  <p style={{
                    color: '#6b7280',
                    marginBottom: '36px',
                    maxWidth: '460px',
                    margin: '0 auto 36px auto',
                    fontSize: '16px',
                    lineHeight: '1.6'
                  }}>
                    {btype.emptyDesc}
                  </p>

                  {/* Two option cards */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '16px',
                    maxWidth: '560px',
                    margin: '0 auto 24px auto'
                  }}>
                    {/* Upload Card */}
                    <div
                      onClick={() => setShowBulkUpload(true)}
                      style={{
                        padding: '24px 20px',
                        background: 'white',
                        borderRadius: '16px',
                        border: `2px solid ${btype.accent}22`,
                        cursor: 'pointer',
                        transition: 'all 0.3s ease',
                        textAlign: 'center',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = btype.accent;
                        e.currentTarget.style.transform = 'translateY(-4px)';
                        e.currentTarget.style.boxShadow = `0 12px 28px ${btype.accent}20`;
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = `${btype.accent}22`;
                        e.currentTarget.style.transform = 'translateY(0)';
                        e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)';
                      }}
                    >
                      <div style={{
                        width: '52px',
                        height: '52px',
                        background: btype.gradient,
                        borderRadius: '14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 14px auto'
                      }}>
                        <FaCloudUploadAlt size={20} style={{ color: 'white' }} />
                      </div>
                      <h4 style={{ fontSize: '16px', fontWeight: '700', color: '#1f2937', marginBottom: '6px' }}>
                        {t('menu.uploadMenu')}
                      </h4>
                      <p style={{ fontSize: '13px', color: '#6b7280', lineHeight: '1.4', margin: 0 }}>
                        {t('menu.uploadMenuDesc')}
                      </p>
                    </div>

                    {/* Manual Add Card */}
                    {canAddMenuItem && <div
                      onClick={() => setShowAddForm(true)}
                      style={{
                        padding: '24px 20px',
                        background: 'white',
                        borderRadius: '16px',
                        border: '2px solid #e5e7eb',
                        cursor: 'pointer',
                        transition: 'all 0.3s ease',
                        textAlign: 'center',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = btype.accent;
                        e.currentTarget.style.transform = 'translateY(-4px)';
                        e.currentTarget.style.boxShadow = `0 12px 28px ${btype.accent}20`;
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = '#e5e7eb';
                        e.currentTarget.style.transform = 'translateY(0)';
                        e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)';
                      }}
                    >
                      <div style={{
                        width: '52px',
                        height: '52px',
                        background: 'linear-gradient(135deg, #6b7280, #4b5563)',
                        borderRadius: '14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 14px auto'
                      }}>
                        <FaPlus size={20} style={{ color: 'white' }} />
                      </div>
                      <h4 style={{ fontSize: '16px', fontWeight: '700', color: '#1f2937', marginBottom: '6px' }}>
                        {btype.add}
                      </h4>
                      <p style={{ fontSize: '13px', color: '#6b7280', lineHeight: '1.4', margin: 0 }}>
                        {t('menu.addItemsDesc')}
                      </p>
                    </div>}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>


      {/* Add/Edit Form Modal */}
      {showAddForm && typeof document !== 'undefined' && createPortal(
        <div
          ref={(el) => { if (el && !el._scrollInit) { el.scrollTop = 0; el._scrollInit = true; } }}
          style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.7)',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'center',
          zIndex: 10002,
          padding: window.innerWidth <= 768 ? '0' : '20px',
          paddingBottom: isMobileEmbed ? '60px' : undefined,
          overflowY: 'auto'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: window.innerWidth <= 768 ? '0' : '12px',
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
            width: '100%',
            maxWidth: window.innerWidth <= 768 ? '100%' : '820px',
            minHeight: window.innerWidth <= 768 ? (isMobileEmbed ? 'auto' : '100vh') : 'auto',
            marginTop: window.innerWidth <= 768 ? '0' : '20px',
            marginBottom: window.innerWidth <= 768 ? '0' : '20px'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: window.innerWidth <= 768 ? '14px 16px' : '16px 24px',
              borderBottom: '1px solid #e5e7eb',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'linear-gradient(135deg, #ef4444, #dc2626)',
              borderRadius: window.innerWidth <= 768 ? '0' : '12px 12px 0 0'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <span style={{
                    fontSize: '28px',
                    width: '44px',
                    height: '44px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'rgba(255,255,255,0.25)',
                    borderRadius: '12px'
                  }}>
                    {btype.icon}
                  </span>
                  <div>
                    <h2 style={{
                      fontSize: '17px',
                      fontWeight: '700',
                      color: 'white',
                      margin: 0
                    }}>
                      {editingItem ? t('menu.editItemTitle', { item: btype.item }) : btype.add}
                    </h2>
                    <span style={{
                      fontSize: '12px',
                      color: 'rgba(255,255,255,0.8)',
                      fontWeight: '500'
                    }}>
                      {btype.label}
                    </span>
                  </div>
                </div>
                <button
                  onClick={resetForm}
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    border: 'none',
                    fontSize: '18px',
                    color: 'white',
                    cursor: 'pointer',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    transition: 'all 0.2s ease',
                    lineHeight: 1
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.35)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.2)';
                  }}
                >
                  ×
                </button>
            </div>
            
            <form onSubmit={handleSubmit} style={{ padding: window.innerWidth <= 768 ? '16px' : '24px' }}>
              <div style={{
                display: 'grid',
                gridTemplateColumns: window.innerWidth <= 768 ? '1fr' : '1fr 1fr',
                gap: '24px',
              }}>
              {/* ===== LEFT COLUMN ===== */}
              <div>
              {/* Name + Short Code row */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: window.innerWidth <= 768 ? '1fr' : '2fr 1fr',
                gap: '16px',
                marginBottom: '16px'
              }}>
                {/* Name */}
                <div>
                  <label style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#374151',
                    marginBottom: '6px'
                  }}>
                    {t('menu.itemNameRequired', { item: btype.item })}
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => { setFormData({...formData, name: e.target.value}); detectDirectTrackableItem(e.target.value); }}
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      border: '1px solid #e5e7eb',
                      borderRadius: '6px',
                      fontSize: '14px',
                      outline: 'none',
                      backgroundColor: 'white',
                      transition: 'border-color 0.2s ease'
                    }}
                    placeholder={t('menu.enterItemName', { item: btype.item.toLowerCase() })}
                    onFocus={(e) => e.target.style.borderColor = btype.accent}
                    onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
                  />
                </div>
                
                {/* Short Code */}
                <div>
                  <label style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#374151',
                    marginBottom: '6px'
                  }}>
                    {t('menu.shortCodeLabel')}
                  </label>
                  <input
                    type="text"
                    value={formData.shortCode}
                    onChange={(e) => setFormData({...formData, shortCode: e.target.value.toUpperCase()})}
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      border: '1px solid #e5e7eb',
                      borderRadius: '6px',
                      fontSize: '14px',
                      outline: 'none',
                      backgroundColor: 'white',
                      transition: 'border-color 0.2s ease'
                    }}
                    placeholder={t('menu.shortCodePlaceholder')}
                    onFocus={(e) => e.target.style.borderColor = btype.accent}
                    onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
                  />
                </div>
              </div>

              {/* HSN / SAC Code (India GST invoice) — optional, shown on bill + GST reports */}
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: '#374151', marginBottom: '6px' }}>
                  HSN / SAC Code <span style={{ color: '#9ca3af', fontWeight: 400 }}>{isIndiaMarket ? '(optional — for GST invoice)' : '(optional)'}</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formData.hsnCode}
                  onChange={(e) => setFormData({ ...formData, hsnCode: e.target.value.replace(/[^0-9]/g, '').slice(0, 8) })}
                  style={{ width: '100%', padding: '12px 16px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '14px', outline: 'none', backgroundColor: 'white', transition: 'border-color 0.2s ease' }}
                  placeholder="e.g. 996331 (restaurant service)"
                  onFocus={(e) => e.target.style.borderColor = btype.accent}
                  onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
                />
                {isIndiaMarket && <p style={{ fontSize: '11px', color: '#9ca3af', margin: '5px 0 0' }}>Shown on the bill &amp; in GST reports. Common: 996331 (restaurant service), or the product HSN for packaged goods.</p>}
              </div>

              {/* Description */}
              <div style={{ marginBottom: '16px' }}>
                <label style={{
                  display: 'block',
                  fontSize: '14px',
                  fontWeight: '500',
                  color: '#374151',
                  marginBottom: '6px'
                }}>
                  {t('menu.description')}
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) => setFormData({...formData, description: e.target.value})}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    fontSize: '14px',
                    outline: 'none',
                    backgroundColor: 'white',
                    resize: 'vertical',
                    minHeight: '80px',
                    transition: 'border-color 0.2s ease'
                  }}
                  rows="3"
                  placeholder={t('menu.describeItem', { item: btype.item.toLowerCase() })}
                  onFocus={(e) => e.target.style.borderColor = btype.accent}
                  onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
                />
              </div>
              
              {/* Price and Category - Mobile-friendly */}
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: window.innerWidth <= 768 ? '1fr' : '1fr 2fr', 
                gap: '16px', 
                marginBottom: '16px' 
              }}>
                {/* Price */}
                <div>
                  {formData.variants && formData.variants.length > 0 && formData.variants.some(v => v.name && v.price) ? (
                    <>
                      <label style={{
                        display: 'block',
                        fontSize: '14px',
                        fontWeight: '500',
                        color: '#374151',
                        marginBottom: '6px'
                      }}>
                        {t('menu.priceLabel', { currency: getCurrencySymbol() })}
                      </label>
                      <div style={{
                        padding: '12px 16px',
                        backgroundColor: '#f3f4f6',
                        border: '1px solid #e5e7eb',
                        borderRadius: '6px',
                        fontSize: '13px',
                        color: '#6b7280'
                      }}>
                        {t('menu.priceSetByVariants') || 'Price is set by variants below'}
                        <div style={{ marginTop: '4px', fontSize: '12px', color: '#9ca3af' }}>
                          {formData.variants.filter(v => v.name && v.price).map(v => `${v.name}: ${getCurrencySymbol()}${v.price}`).join(' · ')}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <label style={{
                        display: 'block',
                        fontSize: '14px',
                        fontWeight: '500',
                        color: '#374151',
                        marginBottom: '6px'
                      }}>
                        {t('menu.priceLabel', { currency: getCurrencySymbol() })}
                      </label>
                      <input
                        type="text"
                        required
                        disabled={formData.complimentary === true}
                        value={formData.complimentary === true ? '0' : formData.price}
                        onChange={(e) => setFormData({...formData, price: e.target.value})}
                        style={{
                          width: '100%',
                          padding: '12px 16px',
                          border: '1px solid #e5e7eb',
                          borderRadius: '6px',
                          fontSize: '14px',
                          outline: 'none',
                          backgroundColor: 'white',
                          transition: 'border-color 0.2s ease'
                        }}
                        placeholder={t('menu.enterPrice')}
                        onFocus={(e) => e.target.style.borderColor = btype.accent}
                        onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
                      />
                    </>
                  )}
                </div>

                {/* Cost to make (optional) — only for the Product Cost & Margin report; never changes prices,
                    bills or tax. A recipe linked to the item, when there is one, takes priority. */}
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '13px', color: '#374151' }}>
                    Cost to make <span style={{ fontWeight: 400, color: '#9ca3af' }}>(optional · {getCurrencySymbol()})</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.costPrice ?? ''}
                    onChange={(e) => setFormData({ ...formData, costPrice: e.target.value })}
                    placeholder="e.g. 35"
                    style={{ width: '100%', padding: '10px 14px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '14px', outline: 'none', backgroundColor: 'white' }}
                  />
                  {(() => {
                    const cost = parseFloat(formData.costPrice);
                    const price = parseFloat(formData.price);
                    if (!(cost >= 0) || !(price > 0) || formData.costPrice === '') {
                      return <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px' }}>What one portion costs you (ingredients). Used for gross-margin reports. Variants can have their own cost.</div>;
                    }
                    const m = price - cost;
                    return (
                      <div style={{ fontSize: '12px', marginTop: '4px', color: m >= 0 ? '#047857' : '#b91c1c', fontWeight: 600 }}>
                        Margin {getCurrencySymbol()}{m.toFixed(2)} ({((m / price) * 100).toFixed(1)}%)
                      </div>
                    );
                  })()}
                </div>

                {/* Tax Inclusive Override */}
                <div>
                  <label style={{
                    display: 'block', marginBottom: '6px', fontWeight: '600',
                    fontSize: '13px', color: '#374151'
                  }}>
                    Tax Pricing
                  </label>
                  <select
                    value={formData.taxInclusive === null || formData.taxInclusive === undefined ? 'default' : formData.taxInclusive ? 'inclusive' : 'exclusive'}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormData(prev => ({
                        ...prev,
                        taxInclusive: val === 'default' ? null : val === 'inclusive'
                      }));
                    }}
                    style={{
                      width: '100%', padding: '12px 16px', border: '1px solid #e5e7eb',
                      borderRadius: '6px', fontSize: '13px', outline: 'none',
                      backgroundColor: 'white', color: '#374151'
                    }}
                  >
                    <option value="default">Follow restaurant setting</option>
                    <option value="inclusive">Price includes tax (back-calculated)</option>
                    <option value="exclusive">Add tax on top</option>
                  </select>
                  <p style={{ fontSize: '11px', color: '#9ca3af', margin: '5px 0 0' }}>
                    {formData.taxInclusive === true
                      ? 'This item’s price already includes tax — the tax is split out of it (MRP + tax).'
                      : formData.taxInclusive === false
                        ? 'Tax is added on top of this item’s price.'
                        : 'Uses the restaurant’s tax setting. To make an item tax-free, use a Tax-Exempt group in Admin → Tax.'}
                  </p>
                </div>

                {/* Channel & Zone Prices — Tree Layout.
                    Hidden when the item has variants: variant prices take priority and the
                    item-level channel prices are never applied (a variant is always chosen). In
                    that case we show a note pointing to the per-variant channel prices instead. */}
                {(formData.variants && formData.variants.length > 0 && formData.variants.some(v => v.name && v.price)) ? (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      {t('menu.channelPricesOptional')}
                    </label>
                    <div style={{ padding: '12px 16px', backgroundColor: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '13px', color: '#6b7280' }}>
                      {t('menu.channelPricesPerVariant') || 'Set Dine-In / Takeaway / Delivery prices per variant on the right — variant prices take priority for items with variants.'}
                    </div>
                  </div>
                ) : (
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '10px' }}>
                    {t('menu.channelPricesOptional')} <span style={{ fontWeight: '400', color: '#9ca3af', fontSize: '12px' }}>{t('menu.optional')}</span>
                  </label>

                  {/* Dine-In */}
                  {(() => {
                    const hasDineIn = formData.dineInPrice !== '' && formData.dineInPrice !== undefined;
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                        <span style={{ fontSize: '14px', width: '22px', textAlign: 'center' }}>🍽️</span>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#334155', width: '70px' }}>{t('menu.dineIn')}</span>
                        <input
                          type="number"
                          placeholder={formData.price ? `${getCurrencySymbol()}${formData.price}` : `${getCurrencySymbol()}0`}
                          value={formData.dineInPrice}
                          onChange={(e) => setFormData(prev => ({ ...prev, dineInPrice: e.target.value }))}
                          min="0" step="0.01"
                          style={{
                            flex: 1, maxWidth: '140px', padding: '7px 10px', borderRadius: '6px',
                            border: hasDineIn ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                            fontSize: '13px', boxSizing: 'border-box',
                            backgroundColor: hasDineIn ? '#f0fdf4' : 'white',
                            fontWeight: hasDineIn ? '600' : '400',
                            color: hasDineIn ? '#166534' : '#374151'
                          }}
                          onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.1)'; }}
                          onBlur={(e) => { e.target.style.borderColor = hasDineIn ? '#10b981' : '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
                        />
                      </div>
                    );
                  })()}

                  {/* Zone children — indented tree under Dine-In */}
                  {multiPricingEnabled && activePricingRules.length > 0 && (() => {
                    const extraRules = activePricingRules.filter(r => {
                      const name = (r.name || '').toLowerCase().trim();
                      return r.isActive && !TAKEAWAY_NAMES.includes(name) && !DELIVERY_NAMES.includes(name) && !DINEIN_NAMES.includes(name)
                        && !isOrderTypeRule(r, currentRestaurant?.posSettings); // GLOVO / UBER… get their own rows below
                    });
                    if (extraRules.length === 0) return null;
                    const inheritedPrice = formData.dineInPrice || formData.price || '';
                    return (
                      <div style={{ marginLeft: '30px', borderLeft: '2px solid #e2e8f0', paddingLeft: '14px', marginBottom: '6px', paddingTop: '2px' }}>
                        {extraRules.map((rule, idx) => {
                          const savedPrice = formData.pricingRules[rule.id];
                          const hasCustom = savedPrice !== undefined && savedPrice !== '' && savedPrice !== null;
                          const isLast = idx === extraRules.length - 1;
                          return (
                            <div key={rule.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: isLast ? '0' : '4px', position: 'relative' }}>
                              <span style={{ position: 'absolute', left: '-15px', top: '50%', width: '12px', height: '1px', backgroundColor: '#e2e8f0' }} />
                              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: hasCustom ? '#10b981' : '#cbd5e1', flexShrink: 0 }} />
                              <span style={{ fontSize: '11px', fontWeight: '500', color: '#64748b', width: '80px', flexShrink: 0 }}>{rule.name}</span>
                              <input
                                type="number"
                                placeholder={inheritedPrice ? `${getCurrencySymbol()}${inheritedPrice}` : `${getCurrencySymbol()}0`}
                                value={hasCustom ? savedPrice : ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setFormData(prev => ({ ...prev, pricingRules: { ...prev.pricingRules, [rule.id]: val === '' ? undefined : val } }));
                                }}
                                min="0" step="0.01"
                                style={{
                                  flex: 1, maxWidth: '120px', padding: '5px 8px', borderRadius: '5px',
                                  border: hasCustom ? '1.5px solid #10b981' : '1px dashed #d1d5db',
                                  fontSize: '12px', boxSizing: 'border-box',
                                  backgroundColor: hasCustom ? '#f0fdf4' : '#fafafa',
                                  fontWeight: hasCustom ? '600' : '400',
                                  fontStyle: hasCustom ? 'normal' : 'italic',
                                  color: hasCustom ? '#166534' : '#94a3b8'
                                }}
                                onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.1)'; e.target.style.fontStyle = 'normal'; }}
                                onBlur={(e) => { e.target.style.borderColor = hasCustom ? '#10b981' : '#d1d5db'; e.target.style.boxShadow = 'none'; if (!hasCustom) e.target.style.fontStyle = 'italic'; }}
                              />
                              {!hasCustom && <span style={{ fontSize: '10px', color: '#94a3b8', fontStyle: 'italic' }}>{t('menu.inherited')}</span>}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* Takeaway */}
                  {(() => {
                    const hasTakeaway = formData.takeawayPrice !== '' && formData.takeawayPrice !== undefined;
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', marginTop: '6px' }}>
                        <span style={{ fontSize: '14px', width: '22px', textAlign: 'center' }}>🥡</span>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#334155', width: '70px' }}>{t('menu.takeaway')}</span>
                        <input
                          type="number"
                          placeholder={formData.price ? `${getCurrencySymbol()}${formData.price}` : `${getCurrencySymbol()}0`}
                          value={formData.takeawayPrice}
                          onChange={(e) => setFormData(prev => ({ ...prev, takeawayPrice: e.target.value }))}
                          min="0" step="0.01"
                          style={{
                            flex: 1, maxWidth: '140px', padding: '7px 10px', borderRadius: '6px',
                            border: hasTakeaway ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                            fontSize: '13px', boxSizing: 'border-box',
                            backgroundColor: hasTakeaway ? '#f0fdf4' : 'white',
                            fontWeight: hasTakeaway ? '600' : '400',
                            color: hasTakeaway ? '#166534' : '#374151'
                          }}
                          onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.1)'; }}
                          onBlur={(e) => { e.target.style.borderColor = hasTakeaway ? '#10b981' : '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
                        />
                      </div>
                    );
                  })()}

                  {/* Delivery */}
                  {(() => {
                    const hasDelivery = formData.deliveryPrice !== '' && formData.deliveryPrice !== undefined;
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                        <span style={{ fontSize: '14px', width: '22px', textAlign: 'center' }}>🛵</span>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#334155', width: '70px' }}>{t('menu.delivery')}</span>
                        <input
                          type="number"
                          placeholder={formData.price ? `${getCurrencySymbol()}${formData.price}` : `${getCurrencySymbol()}0`}
                          value={formData.deliveryPrice}
                          onChange={(e) => setFormData(prev => ({ ...prev, deliveryPrice: e.target.value }))}
                          min="0" step="0.01"
                          style={{
                            flex: 1, maxWidth: '140px', padding: '7px 10px', borderRadius: '6px',
                            border: hasDelivery ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                            fontSize: '13px', boxSizing: 'border-box',
                            backgroundColor: hasDelivery ? '#f0fdf4' : 'white',
                            fontWeight: hasDelivery ? '600' : '400',
                            color: hasDelivery ? '#166534' : '#374151'
                          }}
                          onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.1)'; }}
                          onBlur={(e) => { e.target.style.borderColor = hasDelivery ? '#10b981' : '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
                        />
                      </div>
                    );
                  })()}

                  {/* Your own order types (GLOVO / BOLT / UBER…) with Own prices on — same level as Takeaway / Delivery */}
                  {multiPricingEnabled && activePricingRules
                    .filter(r => r.isActive && isOrderTypeRule(r, currentRestaurant?.posSettings) && !(r.tableMappings || []).length)
                    .map(rule => {
                      const saved = formData.pricingRules?.[rule.id];
                      const has = saved !== undefined && saved !== '' && saved !== null;
                      const inherit = formData.dineInPrice || formData.price || '';
                      return (
                        <div key={rule.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                          <span style={{ fontSize: '14px', width: '22px', textAlign: 'center' }}>🏷️</span>
                          <span style={{ fontSize: '12px', fontWeight: '600', color: '#334155', width: '70px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rule.name}>{rule.name}</span>
                          <input
                            type="number"
                            placeholder={inherit ? `${getCurrencySymbol()}${inherit}` : `${getCurrencySymbol()}0`}
                            value={has ? saved : ''}
                            onChange={(e) => { const val = e.target.value; setFormData(prev => ({ ...prev, pricingRules: { ...(prev.pricingRules || {}), [rule.id]: val === '' ? undefined : val } })); }}
                            min="0" step="0.01"
                            style={{
                              flex: 1, maxWidth: '140px', padding: '7px 10px', borderRadius: '6px',
                              border: has ? '1.5px solid #10b981' : '1px solid #e2e8f0', fontSize: '13px', boxSizing: 'border-box',
                              backgroundColor: has ? '#f0fdf4' : 'white', fontWeight: has ? '600' : '400', color: has ? '#166534' : '#374151'
                            }}
                          />
                          {!has && <span style={{ fontSize: '10.5px', color: '#94a3b8' }}>= Dine-In price</span>}
                        </div>
                      );
                    })}

                  {/* A Dine-In price typed while pricing rules are on but there is no Dine-In rule is not saved —
                      say so instead of losing it quietly (adding a Dine-In rule changes walk-in prices, so not automatic) */}
                  {multiPricingEnabled && formData.dineInPrice !== '' && formData.dineInPrice !== undefined
                    && !activePricingRules.some(r => DINEIN_NAMES.includes((r.name || '').toLowerCase().trim())) && (
                    <p style={{ fontSize: '11.5px', color: '#b91c1c', margin: '6px 0 0', fontWeight: 600 }}>
                      This Dine-In price will not be saved — there is no “Dine-In” price channel yet. Add it in Admin → Pricing Rules first, or leave the box empty.
                    </p>
                  )}

                  <p style={{ fontSize: '11px', color: '#94a3b8', margin: '8px 0 0' }}>
                    {t('menu.emptyZonesInfo')}{' '}
                    <span onClick={() => router.push(isMobileEmbed ? '/mobile/admin' : '/admin')} style={{ color: '#ef4444', cursor: 'pointer', fontWeight: '600' }}>{t('menu.adminPricingRules')}</span>
                  </p>
                </div>
                )}

                {/* Category + Sub-Category moved to the top of the RIGHT column
                    (above Image Upload) — see below. */}

              </div>
              
              {/* Business-Type-Specific Fields — shown FIRST for relevant types */}
                {isBarMode && (
                  <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: '#fdf2f8', borderRadius: '12px', border: '1px solid #fce7f3' }}>
                    <h4 style={{ fontSize: '13px', fontWeight: '600', color: '#831843', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {t('menu.barDetails')}
                    </h4>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.abvPercent')}</label>
                        <input
                          type="number"
                          value={formData.abv || ''}
                          onChange={(e) => setFormData({...formData, abv: e.target.value})}
                          placeholder={t('menu.abvPlaceholder')}
                          min="0"
                          max="100"
                          step="0.1"
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.ingredientsCocktails')}</label>
                        <input
                          type="text"
                          value={formData.ingredients || ''}
                          onChange={(e) => setFormData({...formData, ingredients: e.target.value})}
                          placeholder={t('menu.ingredientsPlaceholder')}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.servingUnit')}</label>
                        <select
                          value={formData.servingUnit || ''}
                          onChange={(e) => setFormData({...formData, servingUnit: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        >
                          <option value="">{t('menu.selectOption')}</option>
                          <option value="ml">{t('menu.ml')}</option>
                          <option value="peg">{t('menu.peg')}</option>
                          <option value="glass">{t('menu.glass')}</option>
                          <option value="bottle">{t('menu.bottle')}</option>
                          <option value="pint">{t('menu.pint')}</option>
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.bottleSize')}</label>
                        <select
                          value={formData.bottleSize || ''}
                          onChange={(e) => setFormData({...formData, bottleSize: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        >
                          <option value="">{t('menu.selectOption')}</option>
                          <option value="180ml">{t('menu.bottleSize180')}</option>
                          <option value="375ml">{t('menu.bottleSize375')}</option>
                          <option value="500ml">{t('menu.bottleSize500')}</option>
                          <option value="750ml">{t('menu.bottleSize750')}</option>
                          <option value="1L">{t('menu.bottleSize1L')}</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {isBakeryMode && (
                  <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: '#fef9ee', borderRadius: '12px', border: '1px solid #fde68a' }}>
                    <h4 style={{ fontSize: '13px', fontWeight: '600', color: '#92400e', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {t('menu.bakeryDetails')}
                    </h4>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.unit')}</label>
                        <select
                          value={formData.unit || ''}
                          onChange={(e) => setFormData({...formData, unit: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        >
                          <option value="">{t('menu.selectOption')}</option>
                          <option value="piece">{t('menu.piece')}</option>
                          <option value="kg">{t('menu.kg')}</option>
                          <option value="gram">{t('menu.gram')}</option>
                          <option value="dozen">{t('menu.dozen')}</option>
                          <option value="box">{t('menu.box')}</option>
                          <option value="slice">{t('menu.slice')}</option>
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.weight')}</label>
                        <input
                          type="text"
                          value={formData.weight || ''}
                          onChange={(e) => setFormData({...formData, weight: e.target.value})}
                          placeholder={t('menu.weightPlaceholder')}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.shelfLifeDays')}</label>
                        <input
                          type="number"
                          value={formData.shelfLife || ''}
                          onChange={(e) => setFormData({...formData, shelfLife: e.target.value})}
                          placeholder={t('menu.shelfLifePlaceholder')}
                          min="0"
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.mfgDate')}</label>
                        <input
                          type="date"
                          value={formData.mfgDate || ''}
                          onChange={(e) => setFormData({...formData, mfgDate: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.expiryDate')}</label>
                        <input
                          type="date"
                          value={formData.expiryDate || ''}
                          onChange={(e) => setFormData({...formData, expiryDate: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {isIceCreamMode && (
                  <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: '#eff6ff', borderRadius: '12px', border: '1px solid #bfdbfe' }}>
                    <h4 style={{ fontSize: '13px', fontWeight: '600', color: '#1e40af', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {t('menu.iceCreamDetails')}
                    </h4>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.servingSize')}</label>
                        <select
                          value={formData.servingSize || ''}
                          onChange={(e) => setFormData({...formData, servingSize: e.target.value})}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        >
                          <option value="">{t('menu.selectOption')}</option>
                          <option value="scoop">{t('menu.scoop')}</option>
                          <option value="cup">{t('menu.cup')}</option>
                          <option value="cone">{t('menu.cone')}</option>
                          <option value="sundae">{t('menu.sundae')}</option>
                          <option value="shake">{t('menu.shake')}</option>
                          <option value="tub">{t('menu.tub')}</option>
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.maxScoops')}</label>
                        <input
                          type="number"
                          value={formData.scoopOptions || ''}
                          onChange={(e) => setFormData({...formData, scoopOptions: e.target.value})}
                          placeholder={t('menu.maxScoopsPlaceholder')}
                          min="1"
                          max="5"
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                    <p style={{ fontSize: '11px', color: '#6b7280', marginTop: '8px', marginBottom: 0 }}>{t('menu.toppingsHint')}</p>
                  </div>
                )}

                {/* AI Stock Suggestion Banner */}
                {stockTrackSuggestion && !formData.isStockManaged && (
                  <div style={{
                    marginBottom: '12px', padding: '10px 14px', backgroundColor: '#fefce8', borderRadius: '10px',
                    border: '1px solid #fde68a', display: 'flex', alignItems: 'center', gap: '10px',
                    animation: 'fadeIn 0.3s ease'
                  }}>
                    <span style={{ fontSize: '18px' }}>💡</span>
                    <div style={{ flex: 1 }}>
                      <p style={{ fontSize: '12px', fontWeight: '600', color: '#92400e', margin: 0 }}>
                        {stockTrackSuggestion.label} detected
                      </p>
                      <p style={{ fontSize: '11px', color: '#a16207', margin: '2px 0 0 0' }}>
                        &quot;{formData.name}&quot; looks like a directly countable item. Enable stock tracking to auto-deduct inventory on each sale.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({
                        ...prev,
                        isStockManaged: true,
                        stockUnit: stockTrackSuggestion.unit || 'pcs',
                        deductionQuantity: 1
                      }))}
                      style={{
                        padding: '6px 14px', backgroundColor: '#f59e0b', color: 'white', border: 'none',
                        borderRadius: '6px', fontSize: '11px', fontWeight: '600', cursor: 'pointer',
                        whiteSpace: 'nowrap', flexShrink: 0
                      }}
                    >
                      Enable Tracking
                    </button>
                  </div>
                )}

                {/* Menu timings — e.g. lunch-only items (enforced by the backend on every order) */}
                <AvailabilityScheduleEditor
                  value={formData.availabilitySchedule || null}
                  onChange={(v) => setFormData(prev => ({ ...prev, availabilitySchedule: v }))} />

                {/* Stock Tracking — direct-sale items (bottles, packets): own count, kept in Inventory too */}
                {(
                <div style={{ marginBottom: '16px', padding: '12px 14px', backgroundColor: formData.isStockManaged ? '#ecfdf5' : '#f0f9ff', borderRadius: '10px', border: `1px solid ${formData.isStockManaged ? '#86efac' : '#bae6fd'}`, transition: 'all 0.2s ease' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: formData.isStockManaged ? '12px' : '0' }}>
                    <input
                      type="checkbox"
                      id="isStockManaged"
                      checked={formData.isStockManaged || false}
                      onChange={(e) => setFormData(prev => ({...prev, isStockManaged: e.target.checked}))}
                      style={{ width: '16px', height: '16px', accentColor: formData.isStockManaged ? '#16a34a' : '#0284c7', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <div style={{ flex: 1 }}>
                      <label htmlFor="isStockManaged" style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: formData.isStockManaged ? '#166534' : '#0c4a6e', cursor: 'pointer' }}>
                        {t('menu.trackStockCount')}
                      </label>
                      <p style={{ fontSize: '11px', color: formData.isStockManaged ? '#15803d' : '#0369a1', margin: '2px 0 0 0' }}>
                        {formData.isStockManaged ? 'Inventory will auto-deduct when this item is sold' : 'Off — selling this item does not reduce inventory.'}
                      </p>
                    </div>
                    {formData.isStockManaged && (
                      <span style={{ fontSize: '11px', fontWeight: '600', color: '#16a34a', backgroundColor: '#dcfce7', padding: '2px 8px', borderRadius: '4px' }}>Active</span>
                    )}
                  </div>
                  {formData.isStockManaged && (
                    <div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '10px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.unitLabel')}</label>
                          <select
                            value={formData.stockUnit || 'pcs'}
                            onChange={(e) => setFormData(prev => ({...prev, stockUnit: e.target.value}))}
                            style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box', backgroundColor: 'white', cursor: 'pointer' }}
                          >
                            <option value="pcs">{t('menu.unitCountPcs')}</option>
                            <option value="kg">{t('menu.unitKg')}</option>
                            <option value="gram">{t('menu.unitGram')}</option>
                            <option value="liter">{t('menu.unitLiter')}</option>
                            <option value="ml">{t('menu.unitMl')}</option>
                            <option value="bottle">{t('menu.unitBottles')}</option>
                            <option value="dozen">{t('menu.unitDozen')}</option>
                            <option value="box">{t('menu.unitBox')}</option>
                            <option value="plate">{t('menu.unitPlate')}</option>
                            <option value="slice">{t('menu.unitSlice')}</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>
                            {(() => { const u = formData.stockUnit || 'pcs'; const labels = { pcs: t('menu.stockLabelQuantity'), kg: t('menu.stockLabelKg'), gram: t('menu.stockLabelGram'), liter: t('menu.stockLabelLiter'), ml: t('menu.stockLabelMl'), bottle: t('menu.stockLabelBottle'), dozen: t('menu.stockLabelDozen'), box: t('menu.stockLabelBox'), plate: t('menu.stockLabelPlate'), slice: t('menu.stockLabelSlice') }; return labels[u] || t('menu.stockLabelDefault'); })()}
                          </label>
                          <input
                            type="number"
                            value={formData.stockQuantity ?? ''}
                            onChange={(e) => setFormData(prev => ({...prev, stockQuantity: e.target.value === '' ? null : (Number.isFinite(parseFloat(e.target.value)) ? parseFloat(e.target.value) : null)}))}
                            placeholder="e.g., 100"
                            min="0"
                            step="any"
                            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>{t('menu.lowAlertAt')}</label>
                          <input
                            type="number"
                            value={formData.lowStockThreshold ?? 5}
                            onChange={(e) => setFormData(prev => ({...prev, lowStockThreshold: e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0)}))}
                            placeholder={t('menu.lowAlertPlaceholder')}
                            min="0"
                            step="any"
                            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: '500', color: '#374151', marginBottom: '4px' }}>Deduct/Sale</label>
                          <input
                            type="number"
                            value={formData.deductionQuantity ?? 1}
                            onChange={(e) => setFormData(prev => ({...prev, deductionQuantity: e.target.value }))}
                            placeholder="1"
                            min="0.001"
                            step="any"
                            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '13px', boxSizing: 'border-box' }}
                          />
                        </div>
                      </div>
                      <p style={{ fontSize: '10px', color: '#6b7280', margin: '8px 0 0 0' }}>
                        Each sale of this item will deduct {formData.deductionQuantity || 1} {formData.stockUnit || 'pcs'} from inventory. No recipe needed for direct items.
                      </p>
                    </div>
                  )}
                  {(() => {
                    // A dish that already has a real recipe: its sales reduce the recipe's ingredients; this box won't change that.
                    const rec = editingItem ? menuItemRecipes[editingItem.id] : null;
                    const realRecipe = rec && !rec.isDirectLink && !/\(stock-linked\)/i.test(rec.name || '') && (rec.ingredients || []).length > 0;
                    return realRecipe ? (
                      <div style={{ marginTop: '10px', padding: '8px 10px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', fontSize: '11px', color: '#78350f', lineHeight: 1.5 }}>
                        This item already has a <b>recipe</b> in Inventory ({(rec.ingredients || []).length} ingredient{(rec.ingredients || []).length === 1 ? '' : 's'}) — each sale reduces those ingredients. You don&apos;t need this box for it.
                      </div>
                    ) : null;
                  })()}
                  {!formData.isStockManaged && (
                    <div style={{ marginTop: '10px', padding: '8px 10px', background: '#fff', border: '1px dashed #bae6fd', borderRadius: '8px', fontSize: '11px', color: '#0c4a6e', lineHeight: 1.5 }}>
                      <b>Sold as-is?</b> (Coke, water bottle, chips packet, beer) — tick this box so each sale reduces its inventory.
                      Having an inventory item with the same name is <b>not</b> enough; it only reduces when this box is on or the item is linked.
                    </div>
                  )}
                  {!isBarMode && (
                    <p style={{ fontSize: '11px', color: '#6b7280', margin: '10px 0 0 0' }}>
                      Made from ingredients (a cooked dish)?{' '}
                      <a href={editingItem?.id ? `/inventory?tab=mapping&link=${encodeURIComponent(editingItem.id)}` : '/inventory?tab=mapping'} target="_blank" rel="noopener noreferrer" style={{ color: '#dc2626', fontWeight: 700, textDecoration: 'none' }}>
                        Create its recipe in Inventory →
                      </a>
                    </p>
                  )}
                </div>
                )}

              {/* Sold by Weight */}
                <div style={{ marginBottom: '16px', padding: '12px 14px', backgroundColor: formData.soldByWeight ? '#fefce8' : '#f0f9ff', borderRadius: '10px', border: `1px solid ${formData.soldByWeight ? '#fde047' : '#bae6fd'}`, transition: 'all 0.2s ease' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: formData.soldByWeight ? '12px' : '0' }}>
                    <input
                      type="checkbox"
                      id="soldByWeight"
                      checked={formData.soldByWeight || false}
                      onChange={(e) => setFormData(prev => ({...prev, soldByWeight: e.target.checked}))}
                      style={{ width: '16px', height: '16px', accentColor: formData.soldByWeight ? '#ca8a04' : '#0284c7', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <div style={{ flex: 1 }}>
                      <label htmlFor="soldByWeight" style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: formData.soldByWeight ? '#854d0e' : '#0c4a6e', cursor: 'pointer' }}>
                        Sold by Weight
                      </label>
                      <p style={{ fontSize: '11px', color: formData.soldByWeight ? '#a16207' : '#0369a1', margin: '2px 0 0 0' }}>
                        {formData.soldByWeight ? 'Price is calculated based on weight from the scale' : 'Enable for items priced per kg/lb (requires weighing scale)'}
                      </p>
                    </div>
                    {formData.soldByWeight && (
                      <span style={{ fontSize: '11px', fontWeight: '600', color: '#ca8a04', backgroundColor: '#fef9c3', padding: '2px 8px', borderRadius: '4px' }}>⚖️ Active</span>
                    )}
                  </div>
                  {formData.soldByWeight && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151' }}>Price Unit:</label>
                        <select
                          value={formData.priceUnit || 'per_kg'}
                          onChange={(e) => setFormData(prev => ({...prev, priceUnit: e.target.value}))}
                          style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px', backgroundColor: 'white' }}
                        >
                          <option value="per_kg">per kg</option>
                          <option value="per_100g">per 100g</option>
                          <option value="per_lb">per lb</option>
                        </select>
                        <p style={{ fontSize: '10px', color: '#6b7280', margin: 0 }}>
                          Price entered above = {formData.priceUnit === 'per_100g' ? `${getCurrencySymbol()}/100g` : formData.priceUnit === 'per_lb' ? `${getCurrencySymbol()}/lb` : `${getCurrencySymbol()}/kg`}
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151', whiteSpace: 'nowrap' }}>PLU Code:</label>
                        <input
                          type="text"
                          value={formData.pluCode || ''}
                          onChange={(e) => {
                            const maxLen = parseInt(currentRestaurant?.posSettings?.scalePluDigits) || 4;
                            const val = e.target.value.replace(/\D/g, '').slice(0, maxLen);
                            setFormData(prev => ({...prev, pluCode: val}));
                          }}
                          placeholder={parseInt(currentRestaurant?.posSettings?.scalePluDigits) === 5 ? '00001' : '0001'}
                          maxLength={parseInt(currentRestaurant?.posSettings?.scalePluDigits) || 4}
                          style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px', backgroundColor: 'white', width: parseInt(currentRestaurant?.posSettings?.scalePluDigits) === 5 ? '90px' : '80px', fontFamily: 'monospace', letterSpacing: '2px' }}
                        />
                        <p style={{ fontSize: '10px', color: '#6b7280', margin: 0 }}>
                          {parseInt(currentRestaurant?.posSettings?.scalePluDigits) === 5 ? '5' : '4'}-digit code programmed in your weighing scale for this item
                        </p>
                      </div>
                    </div>
                  )}
                </div>

              {/* Food Type — compact inline pills */}
              <div style={{ marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{
                    fontSize: '13px',
                    fontWeight: '500',
                    color: '#6b7280',
                  }}>
                    {t('menu.type')}
                  </span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      type="button"
                      onClick={() => setFormData({...formData, isVeg: true})}
                      style={{
                        padding: '4px 14px',
                        border: formData.isVeg === true ? '1.5px solid #16a34a' : '1px solid #d1d5db',
                        borderRadius: '20px',
                        backgroundColor: formData.isVeg === true ? '#f0fdf4' : 'white',
                        color: formData.isVeg === true ? '#16a34a' : '#9ca3af',
                        fontSize: '12px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {t('menu.vegLabel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({...formData, isVeg: false})}
                      style={{
                        padding: '4px 14px',
                        border: formData.isVeg === false ? '1.5px solid #dc2626' : '1px solid #d1d5db',
                        borderRadius: '20px',
                        backgroundColor: formData.isVeg === false ? '#fef2f2' : 'white',
                        color: formData.isVeg === false ? '#dc2626' : '#9ca3af',
                        fontSize: '12px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {t('menu.nonVegLabel')}
                    </button>
                  </div>
                </div>

              </div>{/* END LEFT COLUMN */}

              {/* ===== RIGHT COLUMN ===== */}
              <div>
                {/* Category (moved here — above Image Upload — for prominence) */}
                <div style={{ marginBottom: '16px' }}>
                  <CategoryDropdown
                    label={t('menu.categoryRequired')}
                    value={formData.category}
                    onChange={(value) => setFormData({...formData, category: value, subCategory: ''})}
                    categories={categories}
                    placeholder={t('menu.selectCategory')}
                    restaurantId={currentRestaurant?.id}
                    onCategoryAdded={handleAddNewCategory}
                    onCategoryUpdated={handleCategoryUpdated}
                    onCategoryDeleted={handleCategoryDeleted}
                    onReorder={async (orderedNames) => {
                      // Persist the new category order (bill/POS reads it) + reload fresh from server.
                      await apiClient.reorderMenu(currentRestaurant.id, { categoryOrder: orderedNames });
                      await loadMenuData(currentRestaurant.id, false);
                    }}
                  />
                </div>

                {/* Sub-Category — shown only if the selected category has children */}
                {(() => {
                  const subCats = categories.filter(c => c.parentId === formData.category);
                  if (subCats.length === 0) return null;
                  return (
                    <div style={{ marginBottom: '16px' }}>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {t('menu.subCategory') || 'Sub-Category'}
                      </label>
                      <select
                        value={formData.subCategory}
                        onChange={(e) => setFormData({...formData, subCategory: e.target.value})}
                        className="w-full px-4 py-3 bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      >
                        <option value="">{t('menu.noSubCategory') || 'None'}</option>
                        {subCats.map(sc => (
                          <option key={sc.id} value={sc.id}>{sc.emoji || '🍽️'} {sc.name}</option>
                        ))}
                      </select>
                    </div>
                  );
                })()}

                {/* Report group (Food, Drinks, …) of this item's category — only when the restaurant uses report groups */}
                {(() => {
                  const key = formData.subCategory || formData.category;
                  if (!key) return null;
                  const cat = categories.find(c => c.id === key || c.name === key) || { id: key, name: key };
                  return <div style={{ marginBottom: '16px', marginTop: '-8px' }}><ReportGroupPicker restaurantId={currentRestaurant?.id} category={cat} /></div>;
                })()}

                {/* Kenya KRA eTIMS — per-item tax fields. Shown ONLY for Kenya (KES) stores. */}
                {(currentRestaurant?.currencySettings?.countryCode === 'KE' || currentRestaurant?.currencySettings?.currencyCode === 'KES') && (
                  <div style={{ marginBottom: 16, padding: 12, background: '#fef7f7', border: '1px solid #fde0e0', borderRadius: 10 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#b91c1c', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>🇰🇪</span> KRA eTIMS (Kenya tax)
                    </div>
                    <div style={{ marginBottom: 10 }}>
                      <label className="block text-sm font-medium text-gray-700 mb-2">VAT rate</label>
                      <select
                        value={formData.kraTaxBand}
                        onChange={(e) => setFormData({ ...formData, kraTaxBand: e.target.value })}
                        className="w-full px-4 py-3 bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      >
                        <option value="">Default (16% standard)</option>
                        <option value="B">B — 16% (Standard rated)</option>
                        <option value="E">E — 8%</option>
                        <option value="C">C — 0% (Zero-rated)</option>
                        <option value="A">A — Exempt</option>
                        <option value="D">D — Non-VAT</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">KRA item classification code</label>
                      <input
                        type="text"
                        value={formData.kraItemClassCode}
                        onChange={(e) => setFormData({ ...formData, kraItemClassCode: e.target.value })}
                        placeholder="e.g. 5059690800 (leave blank to use the store default)"
                        className="w-full px-4 py-3 bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      />
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>KRA UNSPSC-based code. Optional — falls back to the default set in Admin → Tax → eTIMS.</div>
                    </div>
                  </div>
                )}

                {/* Image Upload */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#374151',
                    marginBottom: '10px'
                  }}>
                    {t('menu.itemImages', { item: btype.item })}
                  </h4>
                    <ImageUpload
                      onImagesUploaded={handleImagesUploaded}
                      onImageDeleted={handleImageDeleted}
                    existingImages={[...(formData.images || []), ...(formData.tempImages || []).map(temp => ({
                      url: URL.createObjectURL(temp.file),
                      originalName: temp.name,
                      tempId: temp.tempId
                    }))]}
                      maxImages={4}
                      disabled={uploadingImages}
                      uploading={uploadingImages}
                    />
              </div>

              {/* Hide Image Toggle */}
                {editingItem && isOwnerOrAdmin && (
                  <div style={{ marginBottom: '16px', padding: '10px 12px', backgroundColor: formData.hideImage ? '#fef2f2' : '#f9fafb', borderRadius: '8px', border: `1px solid ${formData.hideImage ? '#fecaca' : '#e5e7eb'}`, display: 'flex', alignItems: 'center', gap: '10px', transition: 'all 0.2s ease' }}>
                    <input
                      type="checkbox"
                      id="hideImage"
                      checked={formData.hideImage || false}
                      onChange={(e) => setFormData({...formData, hideImage: e.target.checked})}
                      style={{ width: '16px', height: '16px', accentColor: '#ef4444', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <div style={{ flex: 1 }}>
                      <label htmlFor="hideImage" style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: formData.hideImage ? '#991b1b' : '#374151', cursor: 'pointer' }}>
                        Hide image for this item
                      </label>
                      <p style={{ fontSize: '11px', color: formData.hideImage ? '#b91c1c' : '#6b7280', margin: '2px 0 0 0' }}>
                        Image will not be shown on POS menu across all devices
                      </p>
                    </div>
                  </div>
                )}

              {/* AI Recipe Generation Toggle — replaced by the Stock section above (it created recipes that
                  deducted even when the item was meant to be Not tracked). AI stays in Inventory → Recipes. */}
              {false && !editingItem && !isBarMode && (
                <div style={{ marginBottom: '16px', padding: '10px 12px', backgroundColor: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input
                    type="checkbox"
                    id="generateRecipe"
                    checked={formData.generateRecipe}
                    onChange={(e) => setFormData({...formData, generateRecipe: e.target.checked})}
                    style={{
                      width: '16px',
                      height: '16px',
                      accentColor: '#16a34a',
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  />
                  <div style={{ flex: 1 }}>
                    <label htmlFor="generateRecipe" style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#166534', cursor: 'pointer' }}>
                      {t('menu.generateSmartRecipe')}
                    </label>
                    <p style={{ fontSize: '11px', color: '#15803d', margin: '2px 0 0 0' }}>
                      {t('menu.autoCreateIngredients')}
                    </p>
                  </div>
                </div>
              )}

              {/* Variants Section — always visible on right */}
              <div style={{ marginBottom: '16px' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                  flexWrap: 'wrap',
                  gap: '6px'
                }}>
                  <label style={{
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#374151'
                  }}>
                    {isBarMode ? 'Serving Sizes' : isIceCreamMode ? t('menu.scoopOptions') : isBakeryMode ? t('menu.packSizes') : t('menu.variants')}
                  </label>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={addVariant}
                      style={{
                        padding: '4px 10px',
                        backgroundColor: '#ef4444',
                        color: 'white',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}
                    >
                      <FaPlus size={8} />
                      {t('menu.add')}
                    </button>
                    {isBarMode && (!formData.variants || formData.variants.length === 0) && (
                      <button
                        type="button"
                        onClick={addBarServingVariants}
                        style={{
                          padding: '4px 10px',
                          backgroundColor: '#7c3aed',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '600',
                          cursor: 'pointer'
                        }}
                      >
                        {t('menu.barTemplate')}
                      </button>
                    )}
                    {isBakeryMode && (!formData.variants || formData.variants.length === 0) && (
                      <button
                        type="button"
                        onClick={addBakeryPackVariants}
                        style={{
                          padding: '4px 10px',
                          backgroundColor: '#d97706',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '600',
                          cursor: 'pointer'
                        }}
                      >
                        {t('menu.bakeryTemplate')}
                      </button>
                    )}
                    {isIceCreamMode && (!formData.variants || formData.variants.length === 0) && (
                      <button
                        type="button"
                        onClick={addIceCreamScoopVariants}
                        style={{
                          padding: '4px 10px',
                          backgroundColor: '#2563eb',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '600',
                          cursor: 'pointer'
                        }}
                      >
                        {t('menu.iceCreamTemplate')}
                      </button>
                    )}
                  </div>
                </div>
                {formData.variants && formData.variants.length > 0 && (
                  <div style={{ marginBottom: '10px' }}>
                    <input
                      type="text"
                      data-testid="choice-title"
                      value={formData.choiceTitle || ''}
                      maxLength={60}
                      onChange={(e) => setFormData({ ...formData, choiceTitle: e.target.value })}
                      placeholder={'Question guests see (optional) — e.g. "How would you like your eggs?"'}
                      style={{ width: '100%', padding: '8px 10px', fontSize: '13px', border: '1px solid #e5e7eb', borderRadius: '8px', outline: 'none', boxSizing: 'border-box' }}
                    />
                    <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px' }}>Shown above these options on the POS, QR menu and kiosk. Empty = &ldquo;Choose a size&rdquo;.</div>
                  </div>
                )}
                {formData.variants && formData.variants.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {formData.variants.map((variant, index) => (
                      <div
                        key={index}
                        style={{
                          padding: '10px',
                          backgroundColor: '#f9fafb',
                          border: '1px solid #e5e7eb',
                          borderRadius: '8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <input
                            type="text"
                            placeholder={isBarMode ? t('menu.variantPlaceholderBar') : isIceCreamMode ? t('menu.variantPlaceholderIceCream') : t('menu.variantPlaceholderDefault')}
                            value={variant.name}
                            onChange={(e) => updateVariant(index, 'name', e.target.value)}
                            style={{
                              flex: 1,
                              padding: '8px 10px',
                              border: '1px solid #e5e7eb',
                              borderRadius: '6px',
                              fontSize: '12px',
                              outline: 'none'
                            }}
                          />
                          <input
                            type="number"
                            placeholder={t('menu.price')}
                            value={variant.price}
                            onChange={(e) => updateVariant(index, 'price', e.target.value)}
                            style={{
                              width: '80px',
                              padding: '8px 10px',
                              border: '1px solid #e5e7eb',
                              borderRadius: '6px',
                              fontSize: '12px',
                              outline: 'none'
                            }}
                          />
                          <input
                            type="number"
                            min="0"
                            placeholder="Cost"
                            title="Cost to make this variant (optional) — used only for gross-margin reports"
                            value={variant.costPrice ?? ''}
                            onChange={(e) => updateVariant(index, 'costPrice', e.target.value)}
                            style={{
                              width: '72px',
                              padding: '8px 10px',
                              border: '1px dashed #d1d5db',
                              borderRadius: '6px',
                              fontSize: '12px',
                              outline: 'none'
                            }}
                          />
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            placeholder="×1"
                            title="Recipe multiplier for inventory tracking: Half = 0.5, Full = 1, Large = 1.5. Deducts this fraction of the recipe."
                            value={variant.recipeMultiplier ?? 1}
                            onChange={(e) => updateVariant(index, 'recipeMultiplier', e.target.value)}
                            style={{
                              width: '64px',
                              padding: '8px 10px',
                              border: '1px solid #e5e7eb',
                              borderRadius: '6px',
                              fontSize: '12px',
                              outline: 'none'
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => removeVariant(index)}
                            style={{
                              padding: '8px',
                              backgroundColor: '#fee2e2',
                              color: '#dc2626',
                              border: 'none',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '11px',
                              flexShrink: 0
                            }}
                          >
                            <FaTrash size={9} />
                          </button>
                        </div>
                        {/* Per-variant zone/tier prices (multi-tier). Blank = inherit the variant's base price. */}
                        {multiPricingEnabled && activePricingRules.length > 0 && (variant.name || variant.price) && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '2px', borderTop: '1px dashed #e5e7eb', marginTop: '2px' }}>
                            {activePricingRules.map(rule => (
                              <div key={rule.id} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span style={{ fontSize: '9px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.3px' }}>{rule.name}</span>
                                <input
                                  type="number"
                                  placeholder={variant.price ? `${getCurrencySymbol()}${variant.price}` : 'base'}
                                  value={variant.pricingRules?.[rule.id] ?? ''}
                                  onChange={(e) => updateVariantPricingRule(index, rule.id, e.target.value)}
                                  style={{ width: '76px', padding: '5px 7px', border: '1px solid #e5e7eb', borderRadius: '5px', fontSize: '11px', outline: 'none' }}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        {/* Liquor: what this size takes from bottle stock (set in Inventory → Liquor; a menu edit keeps it) */}
                        {editingItem && variant.name && (variant.stockLink || LIQUOR_CAT_RE.test(String(formData.category || ''))) && (
                          <div style={{ fontSize: '11px', color: variant.stockLink ? '#6d28d9' : '#9ca3af', display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {variant.stockLink
                              ? <span>Stock: {variant.stockLink.kind === 'pour'
                                  ? `${(Number(variant.stockLink.pours) || 1) > 1 ? `${variant.stockLink.pours} tots` : 'tot'}${variant.stockLink.followsSetting === false ? ` ${variant.stockLink.ml} ml` : ''} poured from the ${fmtBottleMl(variant.stockLink.bottleMl)} bottle`
                                  : `one ${fmtBottleMl(variant.stockLink.bottleMl)} bottle`}</span>
                              : <span>Not counted in liquor stock yet</span>}
                            <Link href="/inventory?tab=liquor" style={{ color: '#6d28d9', fontWeight: 600 }}>{variant.stockLink ? 'Liquor stock →' : 'Set up →'}</Link>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{
                    fontSize: '12px',
                    color: '#9ca3af',
                    fontStyle: 'italic',
                    padding: '10px',
                    backgroundColor: '#f9fafb',
                    borderRadius: '6px',
                    border: '1px dashed #d1d5db',
                    margin: 0
                  }}>
                    {isBarMode ? t('menu.variantEmptyBar') : isIceCreamMode ? t('menu.variantEmptyIceCream') : isBakeryMode ? t('menu.variantEmptyBakery') : t('menu.variantEmptyDefault')}
                  </p>
                )}
              </div>

              {/* Modifier Groups / Customizations Section */}
              <div style={{ marginBottom: '16px' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                  flexWrap: 'wrap',
                  gap: '6px'
                }}>
                  <label style={{
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#374151'
                  }}>
                    {t('menu.modifierGroups') || 'Modifier Groups'}
                  </label>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {(!formData.modifierGroups || formData.modifierGroups.length === 0) &&
                      formData.customizations && formData.customizations.length > 0 && (
                      <button
                        type="button"
                        onClick={migrateCustomizationsToGroup}
                        style={{
                          padding: '4px 10px',
                          backgroundColor: '#7c3aed',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '600',
                          cursor: 'pointer'
                        }}
                      >
                        {t('menu.switchToGroups') || 'Switch to Groups'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addModifierGroup}
                      style={{
                        padding: '4px 10px',
                        backgroundColor: '#ef4444',
                        color: 'white',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}
                    >
                      <FaPlus size={8} />
                      {t('menu.addGroup') || 'Add Group'}
                    </button>
                  </div>
                </div>

                {formData.modifierGroups && formData.modifierGroups.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {formData.modifierGroups.map((group, gIdx) => (
                      <div
                        key={group.id || gIdx}
                        style={{
                          border: '1px solid #e5e7eb',
                          borderRadius: '10px',
                          padding: '12px',
                          backgroundColor: '#f9fafb'
                        }}
                      >
                        {/* Group Header */}
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
                          <input
                            type="text"
                            placeholder={t('menu.groupNamePlaceholder') || 'Group name, e.g. Choose Bread'}
                            value={group.name}
                            onChange={(e) => updateModifierGroup(gIdx, 'name', e.target.value)}
                            style={{
                              flex: 1,
                              minWidth: '120px',
                              padding: '7px 10px',
                              border: '1px solid #e5e7eb',
                              borderRadius: '6px',
                              fontSize: '13px',
                              fontWeight: '600',
                              outline: 'none'
                            }}
                          />
                          <label style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '12px',
                            cursor: 'pointer',
                            color: group.required ? '#dc2626' : '#6b7280',
                            fontWeight: '600',
                            whiteSpace: 'nowrap'
                          }}>
                            <input
                              type="checkbox"
                              checked={group.required === true}
                              onChange={(e) => {
                                updateModifierGroup(gIdx, 'required', e.target.checked);
                                if (e.target.checked && (group.min || 0) < 1) {
                                  updateModifierGroup(gIdx, 'min', 1);
                                }
                              }}
                              style={{ accentColor: '#ef4444' }}
                            />
                            {t('menu.required') || 'Required'}
                          </label>
                          <button
                            type="button"
                            onClick={() => removeModifierGroup(gIdx)}
                            style={{
                              padding: '6px',
                              backgroundColor: '#fee2e2',
                              color: '#dc2626',
                              border: 'none',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '11px',
                              flexShrink: 0
                            }}
                          >
                            <FaTrash size={9} />
                          </button>
                        </div>

                        {/* Min/Max Row */}
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: '600' }}>{t('menu.min') || 'Min'}:</span>
                            <input
                              type="number"
                              min="0"
                              value={group.min ?? 0}
                              onChange={(e) => updateModifierGroup(gIdx, 'min', parseInt(e.target.value) || 0)}
                              style={{
                                width: '48px',
                                padding: '4px 6px',
                                border: '1px solid #e5e7eb',
                                borderRadius: '6px',
                                fontSize: '12px',
                                outline: 'none',
                                textAlign: 'center'
                              }}
                            />
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: '600' }}>{t('menu.max') || 'Max'}:</span>
                            <input
                              type="number"
                              min="1"
                              value={group.max ?? 1}
                              onChange={(e) => updateModifierGroup(gIdx, 'max', parseInt(e.target.value) || 1)}
                              style={{
                                width: '48px',
                                padding: '4px 6px',
                                border: '1px solid #e5e7eb',
                                borderRadius: '6px',
                                fontSize: '12px',
                                outline: 'none',
                                textAlign: 'center'
                              }}
                            />
                          </div>
                          <span style={{ fontSize: '11px', color: '#9ca3af', fontStyle: 'italic' }}>
                            {(group.max ?? 1) === 1 ? `(${t('menu.radioSingle') || 'pick one'})` : `(${t('menu.checkboxMulti') || 'multi-select'})`}
                          </span>
                        </div>

                        {/* Show for sizes — only when the item has 2+ sizes. None ticked = every size. */}
                        {(() => {
                          const sizeNames = [...new Set((formData.variants || []).map(v => String(v?.name || '').trim()).filter(Boolean))];
                          if (sizeNames.length < 2) return null;
                          const picked = (Array.isArray(group.forSizes) ? group.forSizes : []).filter(sz => sizeNames.includes(sz));
                          const toggle = (sz) => {
                            const next = picked.includes(sz) ? picked.filter(x => x !== sz) : [...picked, sz];
                            updateModifierGroup(gIdx, 'forSizes', next.length === sizeNames.length ? [] : next);
                          };
                          const chip = (active) => ({
                            padding: '3px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
                            border: `1px solid ${active ? '#ef4444' : '#e5e7eb'}`,
                            backgroundColor: active ? '#fef2f2' : 'white', color: active ? '#dc2626' : '#6b7280'
                          });
                          return (
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: '600' }}>{t('menu.showForSizes') || 'Show for sizes'}:</span>
                              <button type="button" onClick={() => updateModifierGroup(gIdx, 'forSizes', [])} style={chip(picked.length === 0)}>
                                {t('menu.allSizes') || 'All sizes'}
                              </button>
                              {sizeNames.map(sz => (
                                <button key={sz} type="button" onClick={() => toggle(sz)} style={chip(picked.includes(sz))}>{sz}</button>
                              ))}
                            </div>
                          );
                        })()}

                        {/* Items within group */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {(group.items || []).map((item, iIdx) => (
                            <div
                              key={item.id || iIdx}
                              style={{
                                display: 'flex',
                                gap: '8px',
                                alignItems: 'center'
                              }}
                            >
                              <input
                                type="text"
                                placeholder={t('menu.itemNamePlaceholder') || 'e.g. Extra Cheese'}
                                value={item.name}
                                onChange={(e) => updateGroupItem(gIdx, iIdx, 'name', e.target.value)}
                                style={{
                                  flex: 1,
                                  padding: '6px 10px',
                                  border: '1px solid #e5e7eb',
                                  borderRadius: '6px',
                                  fontSize: '12px',
                                  outline: 'none'
                                }}
                              />
                              <input
                                type="number"
                                placeholder={t('menu.price') || 'Price'}
                                min="0"
                                value={item.price}
                                onChange={(e) => updateGroupItem(gIdx, iIdx, 'price', e.target.value.replace(/-/g, ''))}
                                style={{
                                  width: '72px',
                                  padding: '6px 8px',
                                  border: '1px solid #e5e7eb',
                                  borderRadius: '6px',
                                  fontSize: '12px',
                                  outline: 'none'
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => removeGroupItem(gIdx, iIdx)}
                                style={{
                                  padding: '6px',
                                  backgroundColor: '#fee2e2',
                                  color: '#dc2626',
                                  border: 'none',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  fontSize: '11px',
                                  flexShrink: 0
                                }}
                              >
                                <FaTrash size={9} />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => addItemToGroup(gIdx)}
                            style={{
                              fontSize: '11px',
                              color: '#ef4444',
                              backgroundColor: 'transparent',
                              border: '1px dashed #fca5a5',
                              borderRadius: '6px',
                              padding: '6px 10px',
                              cursor: 'pointer',
                              fontWeight: '600',
                              textAlign: 'center'
                            }}
                          >
                            + {t('menu.addItem') || 'Add item'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : formData.customizations && formData.customizations.length > 0 ? (
                  /* LEGACY FLAT CUSTOMIZATIONS UI — for items without groups */
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {formData.customizations.map((customization, index) => (
                      <div
                        key={index}
                        style={{
                          padding: '10px',
                          backgroundColor: '#f9fafb',
                          border: '1px solid #e5e7eb',
                          borderRadius: '8px',
                          display: 'flex',
                          gap: '8px',
                          alignItems: 'center'
                        }}
                      >
                        <input
                          type="text"
                          placeholder={isBarMode ? t('menu.customizationPlaceholderBar') : isIceCreamMode ? t('menu.customizationPlaceholderIceCream') : t('menu.customizationPlaceholderDefault')}
                          value={customization.name}
                          onChange={(e) => updateCustomization(index, 'name', e.target.value)}
                          style={{
                            flex: 1,
                            padding: '8px 10px',
                            border: '1px solid #e5e7eb',
                            borderRadius: '6px',
                            fontSize: '12px',
                            outline: 'none'
                          }}
                        />
                        <input
                          type="number"
                          placeholder={t('menu.price')}
                          min="0"
                          value={customization.price}
                          onChange={(e) => updateCustomization(index, 'price', e.target.value.replace(/-/g, ''))}
                          style={{
                            width: '80px',
                            padding: '8px 10px',
                            border: '1px solid #e5e7eb',
                            borderRadius: '6px',
                            fontSize: '12px',
                            outline: 'none'
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => removeCustomization(index)}
                          style={{
                            padding: '8px',
                            backgroundColor: '#fee2e2',
                            color: '#dc2626',
                            border: 'none',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '11px',
                            flexShrink: 0
                          }}
                        >
                          <FaTrash size={9} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={addCustomization}
                      style={{
                        fontSize: '11px',
                        color: '#ef4444',
                        backgroundColor: 'transparent',
                        border: '1px dashed #fca5a5',
                        borderRadius: '6px',
                        padding: '6px 10px',
                        cursor: 'pointer',
                        fontWeight: '600',
                        textAlign: 'center'
                      }}
                    >
                      + {t('menu.add') || 'Add'}
                    </button>
                  </div>
                ) : (
                  <p style={{
                    fontSize: '12px',
                    color: '#9ca3af',
                    fontStyle: 'italic',
                    padding: '10px',
                    backgroundColor: '#f9fafb',
                    borderRadius: '6px',
                    border: '1px dashed #d1d5db',
                    margin: 0
                  }}>
                    {t('menu.modifierGroupsEmpty') || 'No modifier groups. Add a group to organize your add-ons with selection rules.'}
                  </p>
                )}
              </div>
              </div>{/* END RIGHT COLUMN */}
              </div>{/* END TWO-COLUMN GRID */}

              {/* ── Complimentary (free) dish: price 0, FREE on the QR page, counted in the Comp report ── */}
              <div style={{ marginTop: '4px', marginBottom: '10px', padding: '14px 18px', borderRadius: '16px', background: formData.complimentary ? '#ecfdf5' : '#f8fafc', border: `1px solid ${formData.complimentary ? '#a7f3d0' : '#e5e7eb'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: formData.complimentary ? '#047857' : '#374151' }}>Complimentary (free)</div>
                  <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>Price is 0 and it shows as FREE. Stock is still used, and the Comp report shows how many were given and their cost.</div>
                </div>
                <button type="button" aria-label="Complimentary dish" onClick={() => setFormData({ ...formData, complimentary: !formData.complimentary, ...(formData.complimentary ? {} : { price: '0' }) })}
                  style={{ position: 'relative', width: '48px', height: '27px', borderRadius: '999px', border: 'none', cursor: 'pointer', flexShrink: 0, padding: 0, background: formData.complimentary ? '#059669' : '#e5e7eb', transition: 'background 0.2s ease' }}>
                  <span style={{ position: 'absolute', top: '3px', left: formData.complimentary ? '24px' : '3px', width: '21px', height: '21px', borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.3)', transition: 'left 0.2s ease' }} />
                </button>
              </div>

              {/* ── Hide from the QR / online menu (staff still sell it at the POS) ── */}
              <div style={{ marginTop: '4px', marginBottom: '10px', padding: '14px 18px', borderRadius: '16px', background: formData.hideOnQr ? '#fef2f2' : '#f8fafc', border: `1px solid ${formData.hideOnQr ? '#fecaca' : '#e5e7eb'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: formData.hideOnQr ? '#b91c1c' : '#374151' }}>Hide from the QR / online menu</div>
                  <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>Customers scanning a QR won&apos;t see or order it. Staff can still sell it at the POS.</div>
                </div>
                <button type="button" aria-label="Hide from QR menu" onClick={() => setFormData({ ...formData, hideOnQr: !formData.hideOnQr })}
                  style={{ position: 'relative', width: '48px', height: '27px', borderRadius: '999px', border: 'none', cursor: 'pointer', flexShrink: 0, padding: 0, background: formData.hideOnQr ? '#dc2626' : '#e5e7eb', transition: 'background 0.2s ease' }}>
                  <span style={{ position: 'absolute', top: '3px', left: formData.hideOnQr ? '24px' : '3px', width: '21px', height: '21px', borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.3)', transition: 'left 0.2s ease' }} />
                </button>
              </div>

              {/* ── Public-menu merchandising — feature on the QR menu + badge (full-width, last) ── */}
              <div style={{
                marginTop: '4px', marginBottom: '4px', padding: '16px 18px', borderRadius: '16px',
                background: 'linear-gradient(135deg, #fffbeb 0%, #fff7ed 100%)', border: '1px solid #fde68a'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center', minWidth: 0 }}>
                    <div style={{ width: '42px', height: '42px', borderRadius: '11px', background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '21px', flexShrink: 0, boxShadow: '0 3px 10px rgba(245,158,11,0.35)' }}>⭐</div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '14.5px', fontWeight: 700, color: '#92400e' }}>Feature on the public (QR) menu</div>
                      <div style={{ fontSize: '12px', color: '#b45309', marginTop: '2px' }}>Highlights this item in a “Featured” band at the top of your QR menu.</div>
                    </div>
                  </div>
                  <button type="button" aria-label="Toggle featured" onClick={() => setFormData({ ...formData, featured: !formData.featured })}
                    style={{ position: 'relative', width: '48px', height: '27px', borderRadius: '999px', border: 'none', cursor: 'pointer', flexShrink: 0, padding: 0, background: formData.featured ? 'linear-gradient(135deg, #f59e0b, #d97706)' : '#e5e7eb', transition: 'background 0.2s ease' }}>
                    <span style={{ position: 'absolute', top: '3px', left: formData.featured ? '24px' : '3px', width: '21px', height: '21px', borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.3)', transition: 'left 0.2s ease' }} />
                  </button>
                </div>

                <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px dashed #fcd34d' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: '#92400e', marginBottom: '9px' }}>Badge <span style={{ fontWeight: 400, color: '#b45309' }}>(optional — shows a tag on the item card)</span></div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {[
                      { v: '', label: 'No badge' },
                      { v: 'bestseller', label: '🔥 Bestseller' },
                      { v: 'new', label: '🆕 New' },
                      { v: 'chef', label: '👨‍🍳 Chef’s Special' },
                      { v: 'recommended', label: '⭐ Recommended' },
                    ].map(opt => {
                      const active = (formData.badge || '') === opt.v;
                      return (
                        <button key={opt.v || 'none'} type="button" onClick={() => setFormData({ ...formData, badge: opt.v })}
                          style={{ padding: '7px 14px', borderRadius: '999px', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
                            border: active ? '1.5px solid #f59e0b' : '1.5px solid #fde68a',
                            background: active ? '#f59e0b' : '#fff', color: active ? '#fff' : '#92400e', transition: 'all 0.15s ease' }}>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <p style={{ fontSize: '11px', color: '#b45309', margin: '10px 0 0' }}>Display-only — no effect on price or orders.</p>
                </div>
              </div>

              {/* Sticky Actions Bar */}
              <div style={{
                position: 'sticky',
                bottom: 0,
                display: 'flex',
                gap: isMobileEmbed ? '8px' : '10px',
                justifyContent: 'flex-end',
                margin: window.innerWidth <= 768 ? '16px -16px 0 -16px' : '16px -24px 0 -24px',
                padding: window.innerWidth <= 768 ? (isMobileEmbed ? '10px 12px 70px 12px' : '12px 16px') : '14px 24px',
                borderTop: '1px solid #e5e7eb',
                backgroundColor: '#f9fafb',
                borderRadius: window.innerWidth <= 768 ? '0' : '0 0 12px 12px',
                flexDirection: window.innerWidth <= 768 ? 'column' : 'row'
              }}>
                <button
                  type="button"
                  onClick={resetForm}
                  style={{
                    padding: isMobileEmbed ? '8px 16px' : '10px 24px',
                    backgroundColor: 'white',
                    color: '#374151',
                    fontSize: isMobileEmbed ? '12px' : '13px',
                    fontWeight: '500',
                    border: '1px solid #d1d5db',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    width: window.innerWidth <= 768 ? '100%' : 'auto'
                  }}
                >
                  {t('menu.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={processing}
                  style={{
                    padding: isMobileEmbed ? '8px 20px' : '10px 28px',
                    background: processing ? 'linear-gradient(135deg, #f87171, #ef4444)' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    fontSize: isMobileEmbed ? '12px' : '13px',
                    fontWeight: '600',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: processing ? 'not-allowed' : 'pointer',
                    transition: 'all 0.2s ease',
                    boxShadow: processing ? 'none' : '0 4px 12px rgba(0,0,0,0.15)',
                    width: window.innerWidth <= 768 ? '100%' : 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    opacity: processing ? 0.85 : 1
                  }}
                >
                  {processing && <FaSpinner size={13} style={{ animation: 'spin 1s linear infinite' }} />}
                  {processing ? (editingItem ? t('menu.updatingItem') : t('menu.addingItem')) : editingItem ? t('menu.updateItem', { item: btype.item }) : t('menu.addItemBtn', { item: btype.item })}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Menu Export Modal — portal to render above sidebar */}
      {showExportModal && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }} onClick={() => setShowExportModal(false)}>
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '28px', width: '380px', maxWidth: '90vw', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>Export Menu</h3>
              <button onClick={() => setShowExportModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#9ca3af' }}><FaTimes size={18} /></button>
            </div>
            <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '20px' }}>
              Export {menuItems.filter(item => item.status !== 'deleted').length} menu items with all details including recipes, inventory info, variants, and customizations.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {[
                { format: 'excel', icon: <FaFileExcel size={20} />, label: 'Excel (.xlsx)', desc: 'Full spreadsheet with all columns', color: '#15803d', bg: '#f0fdf4', border: '#a7f3d0' },
                { format: 'csv', icon: <FaFileCsv size={20} />, label: 'CSV (.csv)', desc: 'Universal format, importable anywhere', color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
                { format: 'pdf', icon: <FaFilePdf size={20} />, label: 'PDF (Print)', desc: 'Clean printable table layout', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
              ].map(opt => (
                <button
                  key={opt.format}
                  onClick={() => handleExportMenu(opt.format)}
                  disabled={exportLoading}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '14px', padding: '14px 16px',
                    backgroundColor: opt.bg, border: `1px solid ${opt.border}`, borderRadius: '12px',
                    cursor: exportLoading ? 'wait' : 'pointer', textAlign: 'left', width: '100%',
                    transition: 'all 0.2s', opacity: exportLoading ? 0.6 : 1
                  }}
                  onMouseEnter={e => { if (!exportLoading) { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)'; }}}
                  onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = 'none'; }}
                >
                  <div style={{ color: opt.color }}>{exportLoading ? <FaSpinner size={20} className="spin" /> : opt.icon}</div>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: '600', color: opt.color }}>{opt.label}</div>
                    <div style={{ fontSize: '11px', color: '#6b7280' }}>{opt.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {showTodaySpecial && currentRestaurant?.id && typeof document !== 'undefined' && createPortal(
        <TodaySpecialEditor restaurantId={currentRestaurant.id} onClose={() => setShowTodaySpecial(false)} />, document.body)}
      {showTodaysPrices && currentRestaurant?.id && typeof document !== 'undefined' && createPortal(
        <TodaysPricesEditor
          items={menuItems}
          currencySymbol={getCurrencySymbol()}
          canEditPrice={canEditMenuItem}
          canMarkOutOfStock={canMarkOutOfStock}
          isOnline={isOnline}
          restaurantId={currentRestaurant.id}
          onItemSaved={(itemId, patch) => {
            setMenuItems(items => items.map(item => (item.id === itemId ? { ...item, ...patch } : item)));
            updateMenuItemInAllCaches(currentRestaurant.id, itemId, patch).catch(() => {});
          }}
          onClose={() => setShowTodaysPrices(false)}
        />, document.body)}
      {/* Bulk Upload Modal — lazy-loaded, portal to render above sidebar */}
      {showBulkUpload && typeof document !== 'undefined' && createPortal(
        <BulkMenuUpload
          isOpen={showBulkUpload}
          onClose={() => setShowBulkUpload(false)}
          restaurantId={currentRestaurant?.id}
          onMenuItemsAdded={handleMenuItemsAdded}
          currentMenuItems={menuItems}
          taxSettings={currentRestaurant?.taxSettings}
        />,
        document.body
      )}

      {showBulkModifier && (
        <BulkModifierGroupModal
          isOpen={showBulkModifier}
          onClose={() => setShowBulkModifier(false)}
          restaurantId={currentRestaurant?.id}
          menuItems={menuItems}
          onApplied={() => { if (currentRestaurant?.id) loadMenuData(currentRestaurant.id, false); }}
        />
      )}

      {/* QR Code Modal — lazy-loaded, portal to render above sidebar */}
      {showQRCodeModal && typeof document !== 'undefined' && createPortal(
        <QRCodeModal
          isOpen={showQRCodeModal}
          onClose={() => setShowQRCodeModal(false)}
          restaurantId={currentRestaurant?.id}
          restaurantName={currentRestaurant?.name}
          restaurant={currentRestaurant}
        />,
        document.body
      )}

      {/* Single Item Delete Confirmation Modal */}
      {deleteConfirmItem && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => { if (!isDeleting) setDeleteConfirmItem(null); }}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 10002, padding: '16px',
            animation: 'fadeIn 0.15s ease-out',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'white', borderRadius: '12px',
              padding: '20px', maxWidth: '340px', width: '100%',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)',
              animation: 'slideInUp 0.15s ease-out',
            }}
          >
            <div style={{
              width: '40px', height: '40px', margin: '0 auto 12px',
              backgroundColor: '#fee2e2', borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <FaTrash size={16} color="#dc2626" />
            </div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#1f2937', textAlign: 'center', margin: '0 0 6px 0' }}>
              Delete Item
            </h3>
            <p style={{ fontSize: '13px', color: '#6b7280', textAlign: 'center', margin: '0 0 16px 0', lineHeight: 1.4 }}>
              Are you sure you want to delete <strong style={{ color: '#374151' }}>{deleteConfirmItem.name}</strong>? This cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                onClick={() => setDeleteConfirmItem(null)}
                disabled={isDeleting}
                style={{
                  flex: 1, padding: '8px 12px', fontSize: '13px', fontWeight: 500,
                  backgroundColor: '#f3f4f6', color: '#374151',
                  border: 'none', borderRadius: '8px',
                  cursor: isDeleting ? 'not-allowed' : 'pointer',
                  opacity: isDeleting ? 0.5 : 1,
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={isDeleting}
                style={{
                  flex: 1, padding: '8px 12px', fontSize: '13px', fontWeight: 600,
                  backgroundColor: '#dc2626', color: 'white',
                  border: 'none', borderRadius: '8px',
                  cursor: isDeleting ? 'not-allowed' : 'pointer',
                  opacity: isDeleting ? 0.9 : 1,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                }}
              >
                {isDeleting ? (
                  <>
                    <FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} />
                    Deleting...
                  </>
                ) : 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showHiddenItems && currentRestaurant?.id && (
        <HiddenItemsModal
          restaurantId={currentRestaurant.id}
          onClose={() => setShowHiddenItems(false)}
          onRestored={() => loadMenuData(currentRestaurant.id, false)}
        />
      )}

      {/* Bulk Delete Confirmation Modal — portal to render above sidebar */}
      {showBulkDeleteConfirm && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: '20px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '32px',
            maxWidth: '500px',
            width: '100%',
            boxShadow: '0 20px 40px rgba(0, 0, 0, 0.3)'
          }}>
            {/* Icon */}
            <div style={{
              width: '64px',
              height: '64px',
              margin: '0 auto 24px',
              backgroundColor: '#fee2e2',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <FaExclamationTriangle size={32} color="#dc2626" />
            </div>

            {/* Title */}
            <h2 style={{
              fontSize: '24px',
              fontWeight: 'bold',
              color: '#1f2937',
              marginBottom: '16px',
              textAlign: 'center'
            }}>
              {t('menu.deleteAllTitle')}
            </h2>

            {/* Message */}
            <div style={{
              fontSize: '16px',
              color: '#6b7280',
              marginBottom: '32px',
              lineHeight: '1.6',
              textAlign: 'center'
            }}>
              <p style={{ marginBottom: '12px' }}>
                {t('menu.deleteAllConfirm', { count: menuItems.filter(item => item.status !== 'deleted').length })}
              </p>
              <p style={{ fontSize: '14px', color: '#9ca3af' }}>
                {t('menu.deleteAllWarning')}
              </p>
            </div>

            {/* Reason */}
            <div style={{ marginBottom: '24px' }}>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '6px', textAlign: 'left' }}>
                Reason for deletion *
              </label>
              <textarea
                value={bulkDeleteReason}
                onChange={(e) => setBulkDeleteReason(e.target.value)}
                placeholder="Enter reason for deleting all menu items..."
                rows={3}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  border: '1px solid #d1d5db',
                  borderRadius: '8px',
                  fontSize: '14px',
                  resize: 'vertical',
                  outline: 'none',
                  fontFamily: 'inherit',
                }}
                onFocus={(e) => e.target.style.borderColor = '#6b7280'}
                onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
              />
            </div>

            {/* Buttons */}
            <div style={{
              display: 'flex',
              gap: '12px',
              justifyContent: 'center'
            }}>
              <button
                onClick={() => { setShowBulkDeleteConfirm(false); setBulkDeleteReason(''); }}
                disabled={operationLoading}
                style={{
                  padding: '12px 24px',
                  backgroundColor: '#f3f4f6',
                  color: '#374151',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '16px',
                  fontWeight: '600',
                  cursor: operationLoading ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  opacity: operationLoading ? 0.5 : 1
                }}
                onMouseEnter={(e) => {
                  if (!operationLoading) e.target.style.backgroundColor = '#e5e7eb';
                }}
                onMouseLeave={(e) => {
                  if (!operationLoading) e.target.style.backgroundColor = '#f3f4f6';
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmBulkDelete}
                disabled={operationLoading || !bulkDeleteReason.trim()}
                style={{
                  padding: '12px 24px',
                  background: (operationLoading || !bulkDeleteReason.trim()) ? '#9ca3af' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '16px',
                  fontWeight: '600',
                  cursor: operationLoading ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
                onMouseEnter={(e) => {
                  if (!operationLoading && bulkDeleteReason.trim()) e.target.style.background = 'linear-gradient(135deg, #dc2626, #b91c1c)';
                }}
                onMouseLeave={(e) => {
                  if (!operationLoading && bulkDeleteReason.trim()) e.target.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
                }}
              >
                {operationLoading ? (
                  <>
                    <FaSpinner className="animate-spin" size={16} />
                    Deleting...
                  </>
                ) : (
                  <>
                    <FaTrash size={16} />
                    Yes, Delete All
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Menu Recipe Modal — same style as Inventory Add Recipe */}
      {showMenuRecipeModal && menuRecipeItem && typeof document !== 'undefined' && createPortal(
        <div
          style={{
            position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 10002, padding: 20, overflowY: 'auto',
          }}
          onClick={e => { if (e.target === e.currentTarget) setShowMenuRecipeModal(false); }}
        >
          <div style={{
            backgroundColor: 'white', borderRadius: 14,
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
            width: '100%', maxWidth: '820px',
            marginTop: 20, marginBottom: 20,
            display: 'flex', flexDirection: 'column', maxHeight: isMobileEmbed ? 'calc(var(--app-height, 90vh) - 8px)' : '90vh',
            overflow: 'hidden',
          }}>
            <div style={{
              background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
              padding: '16px 20px', borderRadius: '14px 14px 0 0',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              flexShrink: 0,
            }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'white' }}>
                {menuItemRecipes[menuRecipeItem.id] ? t('menu.recipe') : t('menu.addRecipe')} — {menuRecipeItem.name}
              </h2>
              <button onClick={() => setShowMenuRecipeModal(false)} style={{
                background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white',
                cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex',
                alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(10px)',
              }}>
                <FaTimes size={14} />
              </button>
            </div>
            <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
              <RecipeFormBody
                recipeFormData={menuRecipeFormData}
                setRecipeFormData={setMenuRecipeFormData}
                inventoryItems={menuRecipeInventoryItems}
                addRecipeIngredient={menuRecipeAddIngredient}
                removeRecipeIngredient={menuRecipeRemoveIngredient}
                updateRecipeIngredient={menuRecipeUpdateIngredient}
                addRecipeInstruction={menuRecipeAddInstruction}
                removeRecipeInstruction={menuRecipeRemoveInstruction}
                updateRecipeInstruction={menuRecipeUpdateInstruction}
                handleGenerateRecipeSteps={menuRecipeGenerateSteps}
                generatingSteps={menuRecipeGeneratingSteps}
                handleGenerateFullRecipe={menuRecipeGenerateFull}
                generatingFullRecipe={menuRecipeGenerating}
                recipes={Object.values(menuItemRecipes)}
                editingRecipeId={menuItemRecipes[menuRecipeItem?.id]?.id || null}
              />
            </div>
            {menuRecipeError && (
              <div style={{
                margin: '0 20px', padding: '10px 14px', backgroundColor: '#fef2f2',
                border: '1px solid #fecaca', borderRadius: 8, color: '#dc2626',
                fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
              }}>
                <span style={{ fontSize: 15 }}>⚠</span> {menuRecipeError}
              </div>
            )}
            <div style={{
              padding: '14px 20px', borderTop: '1px solid #e5e7eb', backgroundColor: 'white',
              flexShrink: 0, display: 'flex', justifyContent: 'flex-end', gap: '10px'
            }}>
              <button
                style={{
                  padding: '11px 20px', backgroundColor: '#f1f5f9', color: '#374151', border: '1px solid #e2e8f0',
                  borderRadius: '10px', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                }}
                onClick={() => setShowMenuRecipeModal(false)}
              >
                {t('menu.cancel')}
              </button>
              <button
                style={{
                  padding: '11px 24px', background: 'linear-gradient(135deg, #059669, #10b981)', color: 'white',
                  border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: 700, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s',
                  boxShadow: '0 2px 8px rgba(5,150,105,0.3)',
                  opacity: menuRecipeSaving ? 0.6 : 1, pointerEvents: menuRecipeSaving ? 'none' : 'auto',
                }}
                onClick={menuRecipeSave}
                disabled={menuRecipeSaving}
              >
                {menuRecipeSaving ? t('menu.savingRecipe') : <><FaSave /> {t('menu.saveRecipe')}</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Hidden Camera Input */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        capture="environment"
        multiple
        onChange={handlePhotoUpload}
        style={{ display: 'none' }}
      />

      {/* Photo Capture Modal */}
      {showPhotoCapture && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.8)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10002, // Higher than navigation (1000)
          padding: '20px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '32px',
            maxWidth: '500px',
            width: '100%',
            textAlign: 'center',
            boxShadow: '0 20px 40px rgba(0, 0, 0, 0.3)'
          }}>
            {photoSuccess ? (
              <>
                <div style={{
                  width: '80px',
                  height: '80px',
                  backgroundColor: '#10b981',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 24px'
                }}>
                  <FaCheckCircle size={40} style={{ color: 'white' }} />
                </div>
                <h3 style={{ fontSize: '20px', fontWeight: '700', color: '#1f2937', margin: '0 0 16px 0' }}>
                  Photo Uploaded Successfully!
                </h3>
                <p style={{ fontSize: '16px', color: '#6b7280', margin: '0' }}>
                  Your menu items have been processed and added.
                </p>
              </>
            ) : photoError ? (
              <>
                <div style={{
                  width: '80px',
                  height: '80px',
                  backgroundColor: '#ef4444',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 24px'
                }}>
                  <FaTimes size={40} style={{ color: 'white' }} />
                </div>
                <h3 style={{ fontSize: '20px', fontWeight: '700', color: '#1f2937', margin: '0 0 16px 0' }}>
                  Upload Failed
                </h3>
                <p style={{ fontSize: '16px', color: '#6b7280', margin: '0 0 24px 0' }}>
                  {photoError}
                </p>
                <button
                  onClick={() => {
                    setPhotoError('');
                    setShowPhotoCapture(false);
                  }}
                  style={{
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    padding: '12px 24px',
                    borderRadius: '12px',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: '600',
                    fontSize: '14px'
                  }}
                >
                  Try Again
                </button>
              </>
            ) : photoUploading ? (
              <>
                <div style={{
                  width: '80px',
                  height: '80px',
                  backgroundColor: '#3b82f6',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 24px'
                }}>
                  <FaSpinner size={40} style={{ color: 'white', animation: 'spin 1s linear infinite' }} />
                </div>
                <h3 style={{ fontSize: '20px', fontWeight: '700', color: '#1f2937', margin: '0 0 16px 0' }}>
                  Processing Photo...
                </h3>
                <p style={{ fontSize: '16px', color: '#6b7280', margin: '0' }}>
                  Please wait while we extract menu items from your photo.
                </p>
              </>
            ) : (
              <>
                <div style={{
                  width: '80px',
                  height: '80px',
                  backgroundColor: '#f59e0b',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 24px'
                }}>
                  <FaCamera size={40} style={{ color: 'white' }} />
                </div>
                <h3 style={{ fontSize: '24px', fontWeight: '700', color: '#1f2937', margin: '0 0 16px 0' }}>
                  Take Menu Photo
                </h3>
                <p style={{ fontSize: '16px', color: '#6b7280', margin: '0 0 32px 0' }}>
                  Use your camera to capture menu photos. The AI will automatically extract menu items.
                </p>
                <div style={{
                  display: 'flex',
                  gap: '16px',
                  justifyContent: 'center',
                  flexWrap: 'wrap'
                }}>
                  <button
                    onClick={handleTakePhoto}
                    style={{
                      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                      color: 'white',
                      padding: '16px 24px',
                      borderRadius: '12px',
                      border: 'none',
                      cursor: 'pointer',
                      fontWeight: '600',
                      fontSize: '16px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      minWidth: '140px',
                      justifyContent: 'center'
                    }}
                  >
                    <FaCamera size={18} />
                    Take Photo
                  </button>
                  <button
                    onClick={() => setShowPhotoCapture(false)}
                    style={{
                      background: 'linear-gradient(135deg, #6b7280, #4b5563)',
                      color: 'white',
                      padding: '16px 24px',
                      borderRadius: '12px',
                      border: 'none',
                      cursor: 'pointer',
                      fontWeight: '600',
                      fontSize: '16px',
                      minWidth: '140px'
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* CSS Animations */}
      <style jsx>{`
        @keyframes shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        @keyframes float {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-20px) rotate(180deg); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes slideInUp {
          from { opacity: 0; transform: translateY(20px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes fadeInUp {
          from {
            opacity: 0;
            transform: translateY(30px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes bounce {
          0%, 20%, 50%, 80%, 100% {
            transform: translateY(0);
          }
          40% {
            transform: translateY(-10px);
          }
          60% {
            transform: translateY(-5px);
          }
        }
        @keyframes spin {
          from {
            transform: rotate(0deg);
          }
          to {
            transform: rotate(360deg);
          }
        }
        @keyframes slideInRight {
          from {
            transform: translateX(100px);
            opacity: 0;
          }
          to {
            transform: translateX(0);
            opacity: 1;
          }
        }
      `}</style>
      
      {/* Item Detail Modal */}
      {/* Hide Image Toast */}
      {hideImageToast && (
        <div style={{
          position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)',
          padding: '10px 20px', borderRadius: '10px', zIndex: 10010,
          display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '600',
          boxShadow: '0 8px 24px rgba(0,0,0,0.15)', animation: 'fadeInUp 0.3s ease',
          backgroundColor: hideImageToast.type === 'success' ? '#dcfce7' : hideImageToast.type === 'error' ? '#fee2e2' : '#f0f9ff',
          color: hideImageToast.type === 'success' ? '#166534' : hideImageToast.type === 'error' ? '#991b1b' : '#0c4a6e',
          border: `1px solid ${hideImageToast.type === 'success' ? '#86efac' : hideImageToast.type === 'error' ? '#fca5a5' : '#7dd3fc'}`,
        }}>
          {hideImageToast.type === 'loading' && <FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} />}
          {hideImageToast.type === 'success' && <FaCheckCircle size={12} />}
          {hideImageToast.type === 'error' && <FaExclamationTriangle size={12} />}
          {hideImageToast.message}
        </div>
      )}

      <ItemDetailModal
        item={selectedItem}
        categoryMap={categoryMap}
        isOpen={showItemModal}
        onClose={handleCloseModal}
        onEdit={canEditMenuItem ? handleEdit : undefined}
        onDelete={canDeleteMenuItem ? handleDelete : undefined}
        onToggleAvailability={canMarkOutOfStock ? handleToggleAvailability : undefined}
        getCategoryEmoji={getCategoryEmoji}
        multiPricingEnabled={multiPricingEnabled}
        activePricingRules={activePricingRules}
        formatCurrency={formatCurrency}
        recipe={selectedItem ? menuItemRecipes[selectedItem.id] : null}
        globalHideImages={globalHideImages}
      />
    </div>
  );
};

export default MenuManagement;