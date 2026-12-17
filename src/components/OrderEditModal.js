'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { orderDisplayNumber } from '../utils/orderNumber';
import { createPortal } from 'react-dom';
import { FaTimes, FaSearch, FaSpinner, FaUtensils } from 'react-icons/fa';
import apiClient from '../lib/api';
import OrderSummary from './OrderSummary';
import { getCartSubtotal, getEffectiveItemPrice } from '../utils/billingPrice';
import { lineTaxFlags } from '../utils/taxEngine';
import CategorySubRow from './CategorySubRow';
import { buildCategoryIndex, isAncestorOrSelf } from '../utils/categoryTree';
import MenuItemCard from './MenuItemCard';
import { sanitizeSeat, getOrderItemKey } from '../utils/orderItemKey';
import { isKraPin, kraPinLocked, KRA_PIN_HINT } from '../utils/kraPin';
import { isMpesaMethod } from '../utils/paymentReference';

/**
 * Edit Order modal — rebuilt to reuse the dashboard billing UI.
 * LEFT: searchable menu grid (MenuItemCard). RIGHT: <OrderSummary billingMode>
 * which computes offers/tax/loyalty/wallet/split internally and hands back a
 * single taxData object. Renders via createPortal so it sits above nav.
 */
const OrderEditModal = ({
  isOpen,
  onClose,
  orderId,
  orderNumber,
  selectedRestaurant,
  onOrderUpdated,
  onOrderCompleted,
  mode = 'active',
  editReason = '',
  pinCode = '',
  otp = '',
  // New optional props (orderhistory passes these; defaults keep it safe)
  menuItems = [],
  taxSettings,
  printSettings,
  billingSettings = {},
  multiPricingEnabled = false,
  pricingRules = [],
  activePricingRuleId = null,
  setActivePricingRuleId,
  upiSettings = {},
  whatsappConnected = false,
  countryCode = 'IN',
  businessType = 'restaurant',
  defaultTaxName = 'Tax',
}) => {
  const [order, setOrder] = useState(null);
  const [menuLoadedItems, setMenuLoadedItems] = useState([]);
  const [menuCategories, setMenuCategories] = useState([]); // real category tree (for sub-category drill-down)
  const [selectedCategory, setSelectedCategory] = useState('All Items');
  const [searchTerm, setSearchTerm] = useState('');
  const [modalCart, setModalCart] = useState([]);
  const [modalPaymentMethod, setModalPaymentMethod] = useState('cash');
  const [modalCustomerName, setModalCustomerName] = useState('');
  const [modalCustomerMobile, setModalCustomerMobile] = useState('');
  const [modalCustomerTin, setModalCustomerTin] = useState(''); // customer's KRA PIN (Kenya eTIMS)
  const [modalPaymentReference, setModalPaymentReference] = useState(''); // M-Pesa transaction code
  // The CRM customer OrderSummary resolves from the phone (parity with dashboard),
  // used to re-link customerId on save (loyalty/wallet accrual).
  const [editCustomerData, setEditCustomerData] = useState(null);
  const [activeSeat, setActiveSeat] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const closeTimerRef = useRef(null);

  const seatOrderingEnabled =
    selectedRestaurant?.posSettings?.seatOrdering === 'optional' ||
    selectedRestaurant?.posSettings?.seatOrdering === 'required';

  // Effective menu: prefer the prop, fall back to a locally fetched menu
  const effectiveMenu = (menuItems && menuItems.length > 0) ? menuItems : menuLoadedItems;

  // Portal target + viewport size (client only)
  useEffect(() => {
    setMounted(true);
    const update = () => setIsMobile(typeof window !== 'undefined' && window.innerWidth < 768);
    update();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
  }, []);

  // Cleanup pending close timer on unmount
  useEffect(() => {
    return () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current); };
  }, []);

  // Lock body scroll while open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [isOpen]);

  // Load order (+ menu fallback) when the modal opens
  useEffect(() => {
    if (!isOpen || !selectedRestaurant?.id || (!orderId && !orderNumber)) return;

    setOrder(null);
    setModalCart([]);
    setModalPaymentMethod('cash');
    setModalCustomerName('');
    setModalCustomerMobile('');
    setModalCustomerTin('');
    setModalPaymentReference('');
    setActiveSeat(null);
    setErrorMsg(null);
    setLoading(true);

    (async () => {
      try {
        // Menu fallback: only fetch when the prop is empty
        let liveMenu = (menuItems && menuItems.length > 0) ? menuItems : null;
        if (!liveMenu) {
          try {
            const menuRes = await apiClient.getMenu(selectedRestaurant.id);
            liveMenu = menuRes?.menuItems || [];
            setMenuLoadedItems(liveMenu);
            setMenuCategories(menuRes?.categories || []);
          } catch (menuErr) {
            console.error('Error fetching menu for edit modal:', menuErr);
            liveMenu = [];
          }
        }

        // Load the order
        let response;
        if (orderId) {
          response = await apiClient.getOrderById(orderId);
        } else {
          response = await apiClient.getOrders(selectedRestaurant.id, { search: orderNumber, limit: 1 });
        }

        if (response?.orders && response.orders.length > 0) {
          const ord = response.orders[0];
          setOrder(ord);

          // Rehydrate order.items -> cart (preserves variant/customizations/seat,
          // refreshes price from live menu). Mirrors TableBillingModal.
          const cartItems = (ord.items || []).map(item => {
            const menuItem = liveMenu?.find(m => m.id === (item.menuItemId || item.id));
            // Preserve the price this SETTLED bill was actually billed at — do NOT
            // re-price existing lines to today's menu (that would silently change a
            // completed bill's total if menu prices changed since it was placed, or
            // revert a manually price-edited line). Variant price from the order,
            // then the stored line price, and menu price only as a last resort.
            const variantPriceVal = item.selectedVariant?.price;
            // The server stores a line as price = billed base (variant / zone / edited) + topping
            // prices. The cart keeps the BASE here (toppings stay in selectedCustomizations and are
            // added by getEffectiveItemPrice) — so the billed base is preserved and toppings are
            // counted exactly once (previously variant lines lost their toppings and non-variant
            // lines showed them twice on the item row).
            const toppingsTotal = Array.isArray(item.selectedCustomizations)
              ? item.selectedCustomizations.reduce((sum, c) => sum + (typeof c?.price === 'number' ? c.price : 0), 0)
              : 0;
            const savedUnit = typeof item.price === 'number' ? item.price
              : (item.price != null && !isNaN(parseFloat(item.price)) ? parseFloat(item.price) : null);
            const refreshedPrice = savedUnit != null
              ? Math.max(0, Math.round((savedUnit - toppingsTotal) * 100) / 100)
              : (variantPriceVal != null ? variantPriceVal : (menuItem?.price ?? 0));
            // basePrice is what the server uses as the line base for settled / price-edit lines
            // (it then ADDS the toppings). Orders created normally don't store a basePrice, so the
            // old fallback to item.price (which already includes toppings) made the server count
            // toppings twice on save. Derive it from the server's own stored line price instead.
            const itemBasePrice = savedUnit != null
              ? refreshedPrice
              : (variantPriceVal != null
                ? variantPriceVal
                : (item.basePrice != null ? item.basePrice : (menuItem?.price ?? 0)));
            return {
              id: item.menuItemId || item.id,
              name: menuItem?.name || item.name,
              price: refreshedPrice,
              quantity: item.quantity || 1,
              selectedVariant: item.selectedVariant,
              selectedCustomizations: item.selectedCustomizations,
              basePrice: itemBasePrice,
              isCustomItem: item.isCustomItem || false,
              // Carry the price-edit provenance so it isn't lost on re-save
              priceEdited: item.priceEdited === true,
              ...(item.menuPrice != null ? { menuPrice: item.menuPrice } : {}),
              pricingRules: menuItem?.pricingRules || item.pricingRules || {},
              category: item.category || menuItem?.category || '',
              taxGroupId: menuItem?.taxGroupId || item.taxGroupId || null,
              // Per-item tax flags (order line, else menu) — an inclusive item must not be taxed on top.
              ...lineTaxFlags(item, menuItem),
              notes: item.notes || '',
              ...(item.seat != null ? { seat: item.seat } : {}),
              cartId: `${item.menuItemId || item.id}-${Date.now()}-${Math.random()}`
            };
          });
          setModalCart(cartItems);
          setModalPaymentMethod(ord.paymentMethod || 'cash');
          setModalCustomerName(ord.customerInfo?.name || '');
          setModalCustomerMobile(ord.customerInfo?.phone || '');
          setModalCustomerTin(ord.customerTin || '');
          setModalPaymentReference(ord.paymentReference || '');
        } else {
          setErrorMsg('Order not found');
        }
      } catch (error) {
        console.error('Error fetching order for edit modal:', error);
        setErrorMsg('Failed to load order details');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, orderId, orderNumber, selectedRestaurant?.id, menuItems?.length]);

  // Category tree (auto-detect). Same behavior as the billing screen: when the
  // store has a real hierarchy, the top bar shows top-level categories and the
  // <CategorySubRow> below handles drill-down. Flat stores are unchanged.
  const categoryIndex = useMemo(() => buildCategoryIndex(menuCategories), [menuCategories]);
  const hasCategoryTree = categoryIndex.hasTree;

  // Derive category tabs from the effective menu (top-level only when tree)
  const categories = useMemo(() => {
    if (hasCategoryTree) {
      const list = ['All Items', ...categoryIndex.roots.map(r => r.name)];
      // Surface any item category not in the tree (legacy) so nothing is hidden.
      const seen = new Set(list.map(n => (n || '').toLowerCase()));
      (effectiveMenu || []).forEach(item => {
        const leaf = item.subCategory || item.category;
        if (!leaf || categoryIndex.resolve(leaf)) return;
        if (!seen.has(String(leaf).toLowerCase())) { seen.add(String(leaf).toLowerCase()); list.push(leaf); }
      });
      return list;
    }
    const set = new Set(['All Items']);
    (effectiveMenu || []).forEach(item => { if (item.category) set.add(item.category); });
    return Array.from(set);
  }, [effectiveMenu, hasCategoryTree, categoryIndex]);

  const filteredMenuItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (effectiveMenu || []).filter(item => {
      const matchesCategory = selectedCategory === 'All Items'
        ? true
        : hasCategoryTree
        ? isAncestorOrSelf(selectedCategory, item, categoryIndex)
        : item.category === selectedCategory;
      const matchesSearch = !term ||
        (item.name && item.name.toLowerCase().includes(term)) ||
        (item.shortCode && item.shortCode.toLowerCase().includes(term));
      return matchesCategory && matchesSearch;
    });
  }, [effectiveMenu, selectedCategory, searchTerm, hasCategoryTree, categoryIndex]);

  // ---- Cart handlers (mirror dashboard) ----
  const addToCart = (itemRaw) => {
    if (!itemRaw) return;
    if (itemRaw.isAvailable === false) return;

    let item = itemRaw;
    // Seat-level ordering: stamp the active seat cursor on newly added items
    if (item.seat === undefined && seatOrderingEnabled && sanitizeSeat(activeSeat) !== null) {
      item = { ...item, seat: sanitizeSeat(activeSeat) };
    }

    setModalCart(prev => {
      const targetKey = getOrderItemKey(item);
      const idx = prev.findIndex(ci => getOrderItemKey(ci) === targetKey);
      if (idx !== -1) {
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          quantity: (updated[idx].quantity || 0) + (item.quantity || 1),
        };
        return updated;
      }
      const cartId = `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      return [
        {
          ...item,
          quantity: item.quantity || 1,
          basePrice: typeof item.basePrice === 'number' ? item.basePrice : item.price,
          cartId,
        },
        ...prev,
      ];
    });
  };

  const removeFromCart = (itemId) => {
    setModalCart(prev => prev.map(ci =>
      (ci.cartId === itemId || ci.id === itemId)
        ? { ...ci, quantity: Math.max(0, (ci.quantity || 0) - 1) }
        : ci
    ).filter(ci => ci.quantity > 0));
  };

  const getItemQuantityInCart = (itemId) =>
    modalCart.filter(ci => ci.id === itemId).reduce((sum, ci) => sum + (ci.quantity || 0), 0);

  // Same line logic as the main POS (utils/billingPrice): base + toppings (× weight). No zone
  // re-pricing here on purpose — this modal preserves the billed base of existing lines.
  // No menuItems passed on purpose: no ₹0 → menu-price fallback (a ₹0 line on a settled bill can be
  // intentional, and the server keeps it at ₹0), so this total matches what the server saves.
  const getModalTotalAmount = () => getCartSubtotal(modalCart, {});

  const buildModalItemPayload = (item) => {
    // Unit price INCLUDING toppings — the same convention the server stores (it re-derives the
    // line price server-side anyway).
    const price = getEffectiveItemPrice(item, {});
    const total = price * (item.quantity || 1);
    return {
      menuItemId: item.id || item.menuItemId,
      name: item.name,
      nameAr: item.nameAr || null,
      price,
      quantity: item.quantity || 1,
      total,
      notes: item.notes || '',
      seat: sanitizeSeat(item.seat),
      category: item.category || '',
      categoryId: item.categoryId || null,
      taxGroupId: item.taxGroupId || null,
      ...(item.taxInclusive != null ? { taxInclusive: item.taxInclusive } : {}),
      ...(item.discountApplicable != null ? { discountApplicable: item.discountApplicable } : {}),
      ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
      selectedVariant: item.selectedVariant || null,
      selectedCustomizations: Array.isArray(item.selectedCustomizations) ? item.selectedCustomizations : [],
      basePrice: typeof item.basePrice === 'number' ? item.basePrice : price,
      priceEdited: item.priceEdited === true,
      ...(item.isCustomItem ? { isCustomItem: true } : {}),
    };
  };

  const isManualPrintEnabled = () => printSettings?.manualPrintEnabled !== false;

  const handleClose = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setOrder(null);
    setModalCart([]);
    setSaving(false);
    onClose?.();
  };

  // Kenya eTIMS: on a closed bill not yet at KRA, show the KRA PIN box so it can be added / fixed
  // (then "Send to KRA" puts it on the KRA receipt). Same switch the dashboard billing box uses.
  const kraPinEditable = mode === 'completed' && !!selectedRestaurant?.etimsConfig?.enabled && !!order && !kraPinLocked(order);

  // ---- Save (baseline copied from TableBillingModal.handleModalProcessOrder) ----
  const handleSave = async (taxData = {}) => {
    if (!order || !selectedRestaurant?.id || saving) return;

    // Customer's KRA PIN — sent only when changed on a closed bill that is not yet at KRA
    const pinChanged = kraPinEditable && modalCustomerTin !== (order.customerTin || '');
    if (pinChanged && modalCustomerTin && !isKraPin(modalCustomerTin)) { setErrorMsg(KRA_PIN_HINT); return; }

    setSaving(true);
    setErrorMsg(null);

    const {
      taxBreakdown = [], totalTax = 0, finalAmount = null, subtotal = null,
      serviceChargeAmount, serviceChargeRate, tipAmount, tipPercentage,
      cashReceived, changeReturned, splitPayments, roundOffAmount,
      compItems, voidItems, partialPayAmount, manualDiscount, offerDiscount,
      offerIds, selectedOfferName, totalDiscountAmount, specialInstructions,
      redeemLoyaltyPoints, loyaltyDiscount,
      serviceChargeEnabled, manualDiscountType, manualDiscountValue, staffPerk,
      fullDue,
      couponDiscount, couponCode, couponId,
      walletRedeemAmount, walletCustomerId,
      deliveryInfo: deliveryInfoData, deliveryAddress: deliveryAddrData,
      managerPin, taxInclusiveMode,
      splitBill, ecrResponse,
    } = taxData;

    try {
      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');

      const paymentAmount = finalAmount ?? order.finalAmount ?? order.totalAmount ?? getModalTotalAmount();
      const isFullDue = fullDue === true || (partialPayAmount != null && partialPayAmount === 0);
      const isPartialPayment = !isFullDue && partialPayAmount && partialPayAmount > 0 && partialPayAmount < paymentAmount;

      // The backend PATCH blocks updating a completed/cancelled order unless the
      // payload re-sends status:'completed'. For an already-completed order we
      // re-bill with the edits; for an active order we must NOT force completion
      // (that would prematurely bill it) — leave status/payment fields untouched.
      const isCompletedOrder = mode === 'completed' || order?.status === 'completed';
      // Distinguish "editing an order that was ALREADY completed" from "completing
      // for the first time". For an already-completed bill we re-bill the edits
      // but must NOT re-record payment (duplicate payment doc + clobbers a split
      // method down to 'cash') nor re-date completedAt.
      const wasAlreadyCompleted = order?.status === 'completed';
      // Khata safety: editing an already-completed DUE/PARTIAL bill without an
      // explicit re-payment must keep it due (else OrderSummary defaulting to
      // "paid" would mark the khata collected while the customer's outstanding
      // balance is never decremented). Re-derive outstanding from the new total.
      const wasUnpaid = order?.paymentStatus === 'due' || order?.paymentStatus === 'partial';
      const explicitRepay = partialPayAmount != null || fullDue === true;
      const preserveDue = wasAlreadyCompleted && wasUnpaid && !explicitRepay;
      const preservedPaid = preserveDue ? (Number(order?.paidAmount) || 0) : 0;
      const preservedOutstanding = preserveDue
        ? Math.round(Math.max(0, paymentAmount - preservedPaid) * 100) / 100
        : 0;

      const updateData = {
        // Edited items MUST be sent so item changes persist (both modes)
        items: modalCart.map(buildModalItemPayload),
        // Audit trail for the edit
        editReason: editReason || null,
        ...(pinCode ? { pinCode } : {}),
        ...(otp ? { otp } : {}),
        status: isCompletedOrder ? 'completed' : (order?.status || undefined),
        paymentStatus: preserveDue
          ? order.paymentStatus
          : (isCompletedOrder
            ? (isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid'))
            : (order?.paymentStatus || undefined)),
        // Persist the full-due flag so the due state survives future round-trips
        fullDue: preserveDue ? (order.paymentStatus === 'due') : isFullDue,
        paymentMethod: splitPayments ? 'split' : modalPaymentMethod,
        completedAt: wasAlreadyCompleted
          ? (order?.completedAt || new Date().toISOString())
          : (isCompletedOrder ? new Date().toISOString() : (order?.completedAt || undefined)),
        updatedAt: new Date().toISOString(),
        // Always persist totals (mirror dashboard) — otherwise a tax-free / 0%
        // order keeps its stale finalAmount/totalAmount after an edit because
        // taxBreakdown is empty. taxAmount is 0 when there's no tax.
        totalAmount: subtotal ?? getModalTotalAmount(),
        taxBreakdown: taxBreakdown || [],
        taxAmount: totalTax || 0,
        finalAmount: finalAmount ?? paymentAmount,
        // Send SC / tip / round-off / cash unconditionally (|| null) so REMOVING
        // them during an edit clears the prior values instead of leaving stale ones.
        serviceChargeAmount: serviceChargeAmount || null,
        serviceChargeRate: serviceChargeRate || null,
        ...(serviceChargeEnabled != null && { serviceChargeEnabled }),
        tipAmount: tipAmount || null,
        tipPercentage: tipPercentage || null,
        cashReceived: cashReceived || null,
        changeReturned: changeReturned || null,
        ...(splitPayments && { splitPayments }),
        // Parity with dashboard billing: persist split-among-guests + card-terminal response
        ...(splitBill && { splitBill }),
        ...(ecrResponse && { ecrResponse }),
        roundOffAmount: roundOffAmount || null,
        ...(compItems && { compItems }),
        ...(voidItems && { voidItems }),
        ...(preserveDue && {
          paidAmount: preservedPaid,
          outstandingAmount: preservedOutstanding,
        }),
        ...(!preserveDue && isFullDue && {
          partialPayAmount: 0,
          paidAmount: 0,
          outstandingAmount: Math.round(paymentAmount * 100) / 100,
        }),
        ...(!preserveDue && isPartialPayment && {
          partialPayAmount,
          paidAmount: partialPayAmount,
          outstandingAmount: Math.round((paymentAmount - partialPayAmount) * 100) / 100,
        }),
        // Fully paid — the edited bill IS the final amount the customer paid, so
        // keep paidAmount in sync with the new total (else a raised/lowered bill
        // would show a stale paidAmount, e.g. "paid 40 of 50"). Cashier reconciles
        // the physical cash difference in person.
        ...(!preserveDue && !isFullDue && !isPartialPayment && isCompletedOrder && {
          paidAmount: Math.round(paymentAmount * 100) / 100,
          outstandingAmount: 0,
        }),
        // Discount fields — always include so zeros can clear previous values
        manualDiscount: manualDiscount || 0,
        manualDiscountType: manualDiscountType || null,
        manualDiscountValue: manualDiscountValue != null ? manualDiscountValue : null,
        ...(staffPerk !== undefined ? { staffPerk } : {}), // staff perk: { staffId } / null
        offerDiscount: offerDiscount || 0,
        // Mirror the dashboard-billing payload: the backend "POS override" reads
        // the offer discount from `discountAmount`. Without this, an edited bill
        // stored discountAmount=0 while finalAmount reflected the offer — so the
        // revised receipt showed subtotal 40 / total 31 with no discount line.
        discountAmount: offerDiscount || 0,
        offerIds: offerIds && offerIds.length > 0 ? offerIds : [],
        selectedOfferName: selectedOfferName || null,
        totalDiscountAmount: totalDiscountAmount || 0,
        specialInstructions: specialInstructions || null,
        redeemLoyaltyPoints: redeemLoyaltyPoints || 0,
        loyaltyDiscount: loyaltyDiscount || 0,
        couponDiscount: couponDiscount || null,
        couponCode: couponCode || null,
        couponId: couponId || null,
        walletRedeemAmount: walletRedeemAmount || null,
        walletCustomerId: walletCustomerId || null,
        deliveryInfo: deliveryInfoData || order.deliveryInfo || null,
        deliveryAddress: deliveryAddrData || order.deliveryAddress || null,
        managerPin: managerPin || null,
        taxInclusiveMode: taxInclusiveMode || null,
        // Prefer a freshly-resolved CRM customer (dashboard parity), else keep the
        // order's existing link. Preserve delivery staff assignment on edit.
        customerId: editCustomerData?.id || order.customerId || null,
        assignedStaff: order.assignedStaff || null,
        ...(pinChanged ? { customerTin: modalCustomerTin } : {}),
        // M-Pesa transaction code — only when an M-Pesa method is chosen and the code changed
        ...(isMpesaMethod(modalPaymentMethod, (selectedRestaurant?.posSettings?.paymentMethods || []).find(m => m?.id === modalPaymentMethod)?.label)
          && modalPaymentReference !== (order?.paymentReference || '') ? { paymentReference: modalPaymentReference || null } : {}),
        customerInfo: {
          name: modalCustomerName || order.customerInfo?.name || '',
          phone: modalCustomerMobile || order.customerInfo?.phone || null,
          tableNumber: order.tableNumber || null,
          chairNumber: order.chairNumber || null, // optional per-seat QR — shown next to table on bill
          // Preserve hotel/room + floor context on edit (parity with dashboard)
          roomNumber: order.roomNumber || order.customerInfo?.roomNumber || null,
          floorName: order.floorName || order.customerInfo?.floorName || null,
        },
        lastUpdatedBy: {
          name: currentUser.name || 'Staff',
          id: currentUser.id,
          role: currentUser.role || 'waiter'
        }
      };

      const completedOrderId = order.id;

      await apiClient.updateOrder(completedOrderId, updateData);

      // Record/verify payment ONLY on a FIRST completion. Editing an
      // already-completed bill must not re-verify (that mints a duplicate payment
      // record and collapses a split method to 'cash'); the PATCH already persisted
      // the updated billing state, and the delta is captured by the edit history /
      // auto-refund fields. Skip for split payments too.
      if (isCompletedOrder && !wasAlreadyCompleted && !splitPayments) {
        // Persist the REAL method (incl. custom methods like gpay/phonepe/bank) — do NOT collapse to 'cash'.
        const safePaymentMethod = modalPaymentMethod || 'cash';

        await apiClient.verifyPayment({
          orderId: completedOrderId,
          paymentMethod: safePaymentMethod,
          amount: isPartialPayment ? partialPayAmount : paymentAmount,
          userId: currentUser.id,
          restaurantId: selectedRestaurant.id,
          paymentStatus: isPartialPayment ? 'partial' : 'completed'
        });
      }

      if (isCompletedOrder && !isManualPrintEnabled()) {
        try {
          await apiClient.requestManualPrint(completedOrderId, 'bill');
        } catch (printError) {
          console.error('Auto-print failed:', printError);
        }
      }

      // Re-fetch the saved order so the caller updates its list with the fresh
      // totals, incremented editCount and new editHistory entry (the local `order`
      // is the pre-edit snapshot; passing it would leave "Revised #N" stale).
      let refreshedOrder = order;
      try {
        const refetch = await apiClient.getOrderById(completedOrderId);
        if (refetch?.orders?.[0]) refreshedOrder = refetch.orders[0];
      } catch (_) { /* non-fatal — fall back to the pre-edit order */ }
      onOrderUpdated?.(refreshedOrder);
      onOrderCompleted?.(refreshedOrder);

      // Delay close so OrderSummary can generate the invoice + auto-print fires
      const isRNWebView = typeof window !== 'undefined' && !!window.ReactNativeWebView;
      const wantsPrint = (typeof window !== 'undefined' && !!window.__autoPrintBill) ||
        !!printSettings?.autoPrintOnCompleteBilling ||
        (isRNWebView && !!printSettings?.autoPrintOnBilling);
      closeTimerRef.current = setTimeout(() => handleClose(), wantsPrint ? 3000 : 500);

      return { orderId: completedOrderId };
    } catch (error) {
      console.error('Order edit save error:', error);
      setSaving(false);
      setErrorMsg('Save failed: ' + (error.message || 'Unknown error'));
    }
  };

  if (!isOpen || !mounted) return null;

  const posSettingsForSummary = {
    ...(selectedRestaurant?.posSettings || {}),
    completeBillingLabel: 'Save Changes',
  };

  const modalContent = (
    <div
      style={{
        position: 'fixed', inset: 0,
        background: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 99999, padding: 0,
      }}
      onClick={handleClose}
    >
      <style>{`
        @keyframes editModalSlideUp {
          from { transform: translateY(40px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
        .edit-modal-panel { animation: editModalSlideUp 0.25s cubic-bezier(0.22, 0.61, 0.36, 1); }
        .edit-modal-body { display: flex; flex-direction: row; }
        .edit-modal-left { flex: 1.3; min-width: 0; }
        .edit-modal-right { flex: 1; min-width: 380px; }
        @media (max-width: 768px) {
          .edit-modal-panel {
            max-width: 100% !important; width: 100% !important;
            height: 100dvh !important; max-height: 100dvh !important;
            border-radius: 0 !important;
          }
          .edit-modal-header { border-radius: 0 !important; }
          .edit-modal-body { flex-direction: column; }
          .edit-modal-left, .edit-modal-right { flex: none; width: 100%; min-width: 0; }
          .edit-modal-left { height: 42%; }
          .edit-modal-right { height: 58%; }
        }
      `}</style>
      <div
        className="edit-modal-panel"
        style={{
          background: '#fff', borderRadius: '14px',
          width: '96vw', maxWidth: '1100px', height: '92vh', maxHeight: '92vh',
          overflow: 'hidden',
          boxShadow: '0 24px 80px rgba(0,0,0,0.35), 0 0 0 1px rgba(0,0,0,0.05)',
          display: 'flex', flexDirection: 'column', position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="edit-modal-header" style={{
          background: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
          padding: '12px 16px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderRadius: '14px 14px 0 0', flexShrink: 0,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div style={{
              width: '32px', height: '32px', borderRadius: '8px',
              background: 'rgba(255,255,255,0.15)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <FaUtensils size={14} style={{ color: '#fff' }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '15px', fontWeight: 700, color: '#fff', lineHeight: 1.2 }}>
                Order #{orderDisplayNumber(order) || orderNumber || '—'} — Edit
              </div>
              <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.75)', marginTop: '1px' }}>
                {order?.tableNumber ? `Table ${order.tableNumber}` : (mode === 'completed' ? 'Completed order' : 'Active order')}
                {order?.status ? ` · ${order.status}` : ''}
              </div>
            </div>
          </div>
          <button
            onClick={handleClose}
            style={{
              width: '32px', height: '32px', borderRadius: '50%', border: 'none',
              background: 'rgba(255,255,255,0.15)', color: '#fff', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.25)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.15)'; }}
          >
            <FaTimes size={14} />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: '14px',
          }}>
            <FaSpinner className="animate-spin" size={24} style={{ color: '#dc2626' }} />
            <div style={{ fontSize: '13px', color: '#6b7280', fontWeight: 500 }}>Loading order...</div>
          </div>
        ) : !order ? (
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', padding: '40px',
          }}>
            <div style={{
              width: '56px', height: '56px', borderRadius: '50%', background: '#f3f4f6',
              display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px',
            }}>
              <FaUtensils size={22} style={{ color: '#9ca3af' }} />
            </div>
            <div style={{ fontSize: '14px', color: '#6b7280', fontWeight: 500 }}>{errorMsg || 'No order found'}</div>
          </div>
        ) : (
          <div className="edit-modal-body" style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {/* LEFT: menu grid */}
            <div className="edit-modal-left" style={{
              display: 'flex', flexDirection: 'column', borderRight: '1px solid #e5e7eb', minHeight: 0,
            }}>
              {/* Search + categories (sticky) */}
              <div style={{ padding: '12px 14px', borderBottom: '1px solid #f0f0f0', flexShrink: 0 }}>
                <div style={{ position: 'relative', marginBottom: '10px' }}>
                  <FaSearch style={{
                    position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)',
                    color: '#9ca3af', fontSize: '13px',
                  }} />
                  <input
                    type="text"
                    placeholder="Search menu items..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    style={{
                      width: '100%', padding: '9px 12px 9px 34px',
                      border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none',
                    }}
                  />
                </div>
                <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  {categories.map(category => (
                    <button
                      key={category}
                      onClick={() => setSelectedCategory(category)}
                      style={{
                        padding: '5px 12px', borderRadius: '999px',
                        fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer',
                        border: 'none',
                        background: selectedCategory === category ? '#dc2626' : '#f3f4f6',
                        color: selectedCategory === category ? '#fff' : '#374151',
                      }}
                    >
                      {category}
                    </button>
                  ))}
                </div>
                {/* Sub-category drill-down (auto-detect; renders only for tree stores) */}
                <CategorySubRow
                  categoryIndex={categoryIndex}
                  selectedCategory={selectedCategory}
                  onSelect={setSelectedCategory}
                  theme="light"
                />
              </div>

              {/* Grid */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', minHeight: 0 }}>
                {filteredMenuItems.length > 0 ? (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                    gap: '10px',
                  }}>
                    {filteredMenuItems.map(item => (
                      <MenuItemCard
                        key={item.id}
                        item={item}
                        quantityInCart={getItemQuantityInCart(item.id)}
                        onAddToCart={addToCart}
                        onRemoveFromCart={removeFromCart}
                        onItemClick={addToCart}
                        isMobile={isMobile}
                        useModernDesign={true}
                        cardSize="standard"
                        hideImages={selectedRestaurant?.posSettings?.hideMenuImages}
                      />
                    ))}
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', color: '#9ca3af', padding: '40px 0', fontSize: '13px' }}>
                    No menu items found
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT: OrderSummary */}
            <div className="edit-modal-right" style={{
              display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'auto',
            }}>
              {errorMsg && (
                <div style={{
                  margin: '10px 12px 0', padding: '10px 12px', borderRadius: '8px',
                  background: '#fee2e2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '13px',
                }}>
                  {errorMsg}
                </div>
              )}
              <OrderSummary
                staffPerkSupported
                cart={modalCart}
                setCart={setModalCart}
                orderType={order.orderType || 'dine-in'}
                setOrderType={() => {}}
                paymentMethod={modalPaymentMethod}
                setPaymentMethod={setModalPaymentMethod}
                onClearCart={() => {}}
                onProcessOrder={handleSave}
                onSaveOrder={() => {}}
                onPlaceOrder={() => {}}
                onRemoveFromCart={() => {}}
                onAddToCart={() => {}}
                onUpdateCartItemQuantity={(cartId, newQty) => {
                  setModalCart(prev => prev.map(item =>
                    item.cartId === cartId ? { ...item, quantity: newQty } : item
                  ).filter(item => item.quantity > 0));
                }}
                onTableNumberChange={() => {}}
                onCustomerNameChange={(val) => setModalCustomerName(val)}
                onCustomerMobileChange={(val) => setModalCustomerMobile(val)}
                etimsEnabled={kraPinEditable}
                customerTin={modalCustomerTin}
                onCustomerTinChange={setModalCustomerTin}
                paymentReference={modalPaymentReference}
                onPaymentReferenceChange={setModalPaymentReference}
                processing={saving}
                placingOrder={false}
                orderSuccess={false}
                setOrderSuccess={() => {}}
                error={null}
                getTotalAmount={getModalTotalAmount}
                tableNumber={order.tableNumber || ''}
                selectedTable={{
                  id: null,
                  name: order.tableNumber || '',
                  floor: order.floorName || null,
                  floorId: order.floorId || null,
                }}
                customerName={modalCustomerName}
                customerMobile={modalCustomerMobile}
                orderLookup=""
                setOrderLookup={() => {}}
                currentOrder={order}
                setCurrentOrder={() => {}}
                onShowQRCode={() => {}}
                restaurant={selectedRestaurant}
                restaurantId={selectedRestaurant?.id}
                restaurantName={selectedRestaurant?.name || ''}
                taxSettings={taxSettings}
                printSettings={printSettings}
                menuItems={effectiveMenu}
                onClose={handleClose}
                billingMode={true}
                allowCompletedEdit={true}
                onCustomerDataChange={setEditCustomerData}
                billingSettings={billingSettings}
                multiPricingEnabled={multiPricingEnabled}
                pricingRules={pricingRules}
                activePricingRuleId={activePricingRuleId}
                setActivePricingRuleId={setActivePricingRuleId || (() => {})}
                countryCode={countryCode}
                businessType={businessType}
                defaultTaxName={defaultTaxName}
                upiSettings={upiSettings}
                whatsappConnected={whatsappConnected}
                posSettings={posSettingsForSummary}
                seatOrderingEnabled={seatOrderingEnabled}
                activeSeat={activeSeat}
                setActiveSeat={setActiveSeat}
                userRole={(() => { try { return JSON.parse(localStorage.getItem('user') || '{}').role || 'waiter'; } catch { return 'waiter'; } })()}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};

export default OrderEditModal;
