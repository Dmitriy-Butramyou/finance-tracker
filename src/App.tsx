/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Coins,
  Edit3,
  HardDrive,
  Landmark,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import { api, ApiError } from './api';
import {
  AccountModal,
  ConfirmDeleteModal,
  EntryModal,
  EntryModalMode,
  TransferModal,
} from './components/AccountAndEntryModals';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import {
  ApprovalGateScreen,
  AuthModal,
} from './components/AuthAndApprovalGate';
import { CurrencyModal } from './components/CurrencySettings';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  AdminApprovalSection,
  FamilyWorkspaceSection,
} from './components/FamilyAndAdminViews';
import {
  GuestFamilyPromptSection,
  GuestModeBanner,
  GuestUserPanelSection,
  SyncStatusBanner,
} from './components/GuestModeViews';
import {
  EditScopeModal,
  ReminderSettingsModal,
  SnoozeOccurrenceModal,
  SubscriptionFormModal,
} from './components/SubscriptionModals';
import { SubscriptionsView } from './components/SubscriptionsView';
import { UserPanelSection } from './components/UserPanelSection';
import { WelcomeEntryScreen } from './components/WelcomeEntryScreen';
import { ApiRepository } from './repositories/apiRepository';
import {
  CreateSubscriptionInput,
  FinanceRepository,
  GUEST_CURRENCY_STORAGE_KEY,
  GUEST_OWNER_ID,
  GUEST_REMINDER_DAYS_STORAGE_KEY,
  GUEST_STORAGE_KEY,
  UpdateSubscriptionInput,
  WorkspaceFinanceSnapshot,
} from './repositories/financeRepository';
import { LocalStorageRepository } from './repositories/localStorageRepository';
import {
  AccountCategory,
  ApprovalStatus,
  AuthMode,
  DEFAULT_REMINDER_DAYS,
  FamilyWorkspace,
  FinanceAccount,
  FxRatesSnapshot,
  GuestDataSummary,
  LedgerEntry,
  SubscriptionEditScope,
  SubscriptionItem,
  SubscriptionOccurrence,
  SubscriptionStatus,
  UserProfile,
  UserRole,
  WorkspaceScope,
  WorkspaceView,
} from './types/finance';
import {
  formatCurrency,
  formatDateDisplay,
  getEntrySignedDelta,
  getTodayDateString,
  normalizeCurrencySymbol,
  roundAmount,
} from './utils/formatters';
import {
  DEFAULT_FX_RATES_SNAPSHOT,
  getDueSoonReminders,
  resolvePrimaryCurrencyCode,
} from './utils/subscriptions';
import { parseOAuthReturnParams, resolveAppEntryGate } from './utils/welcomeGate';

const INVITE_CODE_STORAGE_KEY = 'fintrack_invite_code';
const LEGACY_INVITE_CODE_STORAGE_KEY = 'patrimoine_invite_code';

type ActiveSection = 'overview' | 'ledger' | 'subscriptions' | 'family' | 'profile' | 'admin';

function MainFinanceTracker() {
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  // Storage repositories (LocalStorage for Guest Mode, PostgreSQL API for approved users)
  const localRepository = useMemo(() => new LocalStorageRepository(), []);
  const apiRepository = useMemo(() => new ApiRepository(), []);
  const isAuthenticated = Boolean(userProfile);
  const isApprovedUser = userProfile?.status === 'approved';
  const isGuestMode = !userProfile;
  const activeRepository: FinanceRepository = isApprovedUser ? apiRepository : localRepository;
  const activeRepositoryRef = useRef<FinanceRepository>(activeRepository);
  activeRepositoryRef.current = activeRepository;

  // Display currency symbol & default reminder lead time state
  const [guestCurrencySymbol, setGuestCurrencySymbol] = useState<string>(() =>
    localRepository.getCurrencySymbol()
  );
  const activeCurrencySymbol =
    isAuthenticated && userProfile
      ? normalizeCurrencySymbol(userProfile.currencySymbol)
      : guestCurrencySymbol;

  const [guestDefaultReminderDays, setGuestDefaultReminderDays] = useState<number>(() =>
    localRepository.getDefaultReminderDays()
  );
  const activeDefaultReminderDays =
    isAuthenticated && userProfile
      ? userProfile.defaultReminderDays ?? DEFAULT_REMINDER_DAYS
      : guestDefaultReminderDays;

  const [fxRates, setFxRates] = useState<FxRatesSnapshot>(DEFAULT_FX_RATES_SNAPSHOT);

  // Guest storage & post-auth sync state
  const [guestSummary, setGuestSummary] = useState<GuestDataSummary>(() =>
    localRepository.getGuestSummary()
  );
  const [guestModeEntered, setGuestModeEntered] = useState(false);
  const [oauthAuthError, setOauthAuthError] = useState<string | null>(null);
  const [oauthAuthMode, setOauthAuthMode] = useState<AuthMode | undefined>(undefined);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [syncErrorMessage, setSyncErrorMessage] = useState<string | null>(null);
  const syncInFlightRef = useRef(false);

  const hasGuestData =
    guestSummary.accountCount > 0 ||
    guestSummary.entryCount > 0 ||
    (guestSummary.subscriptionCount ?? 0) > 0;
  const entryGate = resolveAppEntryGate({
    authReady,
    userStatus: userProfile ? userProfile.status : null,
    hasGuestData,
    guestModeEntered,
  });

  // Auth modal & Clear local guest data confirmation state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthMode>('signin');
  const [authModalInitialError, setAuthModalInitialError] = useState<string | undefined>(undefined);
  const [clearGuestConfirmOpen, setClearGuestConfirmOpen] = useState(false);

  // Navigation & Workspace view state
  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('personal');
  const prevFamilyIdRef = useRef<string>('');

  // Server-synced collections
  const [personalAccounts, setPersonalAccounts] = useState<FinanceAccount[]>([]);
  const [familyAccounts, setFamilyAccounts] = useState<FinanceAccount[]>([]);
  const [sharedPersonalAccounts, setSharedPersonalAccounts] = useState<FinanceAccount[]>([]);
  const [personalEntries, setPersonalEntries] = useState<LedgerEntry[]>([]);
  const [familyEntries, setFamilyEntries] = useState<LedgerEntry[]>([]);
  const [sharedPersonalEntries, setSharedPersonalEntries] = useState<LedgerEntry[]>([]);
  const [personalSubscriptions, setPersonalSubscriptions] = useState<SubscriptionItem[]>([]);
  const [familySubscriptions, setFamilySubscriptions] = useState<SubscriptionItem[]>([]);
  const [familyWorkspace, setFamilyWorkspace] = useState<FamilyWorkspace | null>(null);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [togglingAccountId, setTogglingAccountId] = useState<string | null>(null);

  // Ledger filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterAccountId, setFilterAccountId] = useState<string>('ALL');
  const [filterEntryKind, setFilterEntryKind] = useState<'ALL' | 'deposit' | 'withdrawal' | 'transfer'>('ALL');

  // Modals state
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountModalDefaultScope, setAccountModalDefaultScope] = useState<WorkspaceScope>('personal');
  const [editingAccount, setEditingAccount] = useState<FinanceAccount | null>(null);

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryModalDefaultAccount, setEntryModalDefaultAccount] = useState<string | undefined>(undefined);
  const [entryModalMode, setEntryModalMode] = useState<EntryModalMode>('deposit');
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);

  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferDefaultFromId, setTransferDefaultFromId] = useState<string | undefined>(undefined);
  const [currencyModalOpen, setCurrencyModalOpen] = useState(false);

  // Subscription modals state
  const [subModalOpen, setSubModalOpen] = useState(false);
  const [subModalDefaultStartDate, setSubModalDefaultStartDate] = useState<string | undefined>(
    undefined
  );
  const [editingSubscription, setEditingSubscription] = useState<SubscriptionItem | null>(null);
  const [editingSubOccurrence, setEditingSubOccurrence] = useState<SubscriptionOccurrence | null>(
    null
  );
  const [editScopePending, setEditScopePending] = useState<{
    subscription: SubscriptionItem;
    occurrenceDate: string;
    occurrenceEffectiveDate: string;
    draft: UpdateSubscriptionInput;
  } | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<SubscriptionOccurrence | null>(null);
  const [reminderSettingsOpen, setReminderSettingsOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'account'; account: FinanceAccount }
    | { kind: 'entry'; entry: LedgerEntry }
    | { kind: 'subscription'; subscription: SubscriptionItem }
    | null
  >(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setErrorBanner(null);
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  const refreshGuestSummary = useCallback(() => {
    setGuestSummary(localRepository.getGuestSummary());
  }, [localRepository]);

  const surfaceCorruptedStorageWarningIfNeeded = useCallback(() => {
    if (localRepository.consumeCorruptedDataWarning()) {
      setErrorBanner(
        'Local guest data in this browser appeared corrupted and was safely reset to an empty workspace.'
      );
    }
  }, [localRepository]);

  const openAuthModal = useCallback((mode: AuthMode, initialError?: string) => {
    setAuthModalMode(mode);
    setAuthModalInitialError(initialError);
    setAuthModalOpen(true);
  }, []);

  const handleEnterGuestMode = useCallback(() => {
    setGuestModeEntered(true);
    setOauthAuthError(null);
    setOauthAuthMode(undefined);
  }, []);

  const resetCollections = useCallback(() => {
    setPersonalAccounts([]);
    setFamilyAccounts([]);
    setSharedPersonalAccounts([]);
    setPersonalEntries([]);
    setFamilyEntries([]);
    setSharedPersonalEntries([]);
    setPersonalSubscriptions([]);
    setFamilySubscriptions([]);
    setFamilyWorkspace(null);
    setAllUsers([]);
  }, []);

  const resetTransientUiState = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setActiveSection('overview');
    setWorkspaceView('personal');
    setSearchQuery('');
    setFilterAccountId('ALL');
    setFilterEntryKind('ALL');
    setAccountModalOpen(false);
    setEditingAccount(null);
    setEntryModalOpen(false);
    setEditingEntry(null);
    setTransferModalOpen(false);
    setTransferDefaultFromId(undefined);
    setCurrencyModalOpen(false);
    setSubModalOpen(false);
    setSubModalDefaultStartDate(undefined);
    setEditingSubscription(null);
    setEditingSubOccurrence(null);
    setEditScopePending(null);
    setSnoozeTarget(null);
    setReminderSettingsOpen(false);
    setDeleteTarget(null);
    setClearGuestConfirmOpen(false);
    setAuthModalOpen(false);
    setAuthModalInitialError(undefined);
    setGuestModeEntered(false);
    setOauthAuthError(null);
    setOauthAuthMode(undefined);
    setSyncStatus('idle');
    setSyncErrorMessage(null);
    setErrorBanner(null);
    setToastMessage(null);
  }, []);

  const applyWorkspaceSnapshot = useCallback((snapshot: WorkspaceFinanceSnapshot) => {
    if (snapshot.profile) {
      setUserProfile(snapshot.profile);
    }
    setFamilyWorkspace(snapshot.family);
    setPersonalAccounts(snapshot.personalAccounts);
    setFamilyAccounts(snapshot.familyAccounts);
    setSharedPersonalAccounts(snapshot.sharedPersonalAccounts);
    setPersonalEntries(snapshot.personalEntries);
    setFamilyEntries(snapshot.familyEntries);
    setSharedPersonalEntries(snapshot.sharedPersonalEntries);
    setPersonalSubscriptions(snapshot.personalSubscriptions ?? []);
    setFamilySubscriptions(snapshot.familySubscriptions ?? []);
    setAllUsers(snapshot.allUsers);
  }, []);

  // Capture ?invite=CODE from URL query string
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite')?.trim().toUpperCase() || null;
    if (code) {
      sessionStorage.setItem(INVITE_CODE_STORAGE_KEY, code);
      sessionStorage.removeItem(LEGACY_INVITE_CODE_STORAGE_KEY);
      return code;
    }
    const current = sessionStorage.getItem(INVITE_CODE_STORAGE_KEY);
    if (current) {
      return current;
    }
    const legacy = sessionStorage.getItem(LEGACY_INVITE_CODE_STORAGE_KEY);
    if (legacy) {
      sessionStorage.setItem(INVITE_CODE_STORAGE_KEY, legacy);
      sessionStorage.removeItem(LEGACY_INVITE_CODE_STORAGE_KEY);
      return legacy;
    }
    return null;
  });

  const clearPendingInviteCode = useCallback(() => {
    sessionStorage.removeItem(INVITE_CODE_STORAGE_KEY);
    sessionStorage.removeItem(LEGACY_INVITE_CODE_STORAGE_KEY);
    setPendingInviteCode(null);
  }, []);

  // Parse ?auth_error=... and ?auth_mode=... from URL query string on mount and strip them from the address bar
  useEffect(() => {
    const rawParams = new URLSearchParams(window.location.search);
    if (!rawParams.has('auth_error') && !rawParams.has('auth_mode')) {
      return;
    }
    const parsed = parseOAuthReturnParams(window.location.search);
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${parsed.cleanedSearch}${window.location.hash}`
    );
    if (parsed.errorMessage) {
      setOauthAuthError(parsed.errorMessage);
      setOauthAuthMode(parsed.authMode);
    }
  }, []);

  // Route parsed OAuth errors inline on WelcomeEntryScreen vs. AuthModal on Guest Dashboard
  useEffect(() => {
    if (!authReady || !oauthAuthError) return;
    if (entryGate === 'welcome') {
      // Rendered inline inside WelcomeEntryScreen's Right Card (no duplicate AuthModal)
      return;
    }
    if (entryGate === 'workspace' && isGuestMode) {
      openAuthModal(oauthAuthMode ?? 'signin', oauthAuthError);
      setOauthAuthError(null);
      setOauthAuthMode(undefined);
      return;
    }
    setOauthAuthError(null);
    setOauthAuthMode(undefined);
  }, [authReady, entryGate, isGuestMode, oauthAuthError, oauthAuthMode, openAuthModal]);

  const refreshWorkspaceState = useCallback(
    async (repoOverride?: FinanceRepository) => {
      const targetRepo = repoOverride ?? activeRepositoryRef.current;
      try {
        const snapshot = await targetRepo.getWorkspaceData();
        applyWorkspaceSnapshot(snapshot);
        if (targetRepo.mode === 'guest') {
          refreshGuestSummary();
        }
      } catch (error) {
        if (
          targetRepo.mode === 'authenticated' &&
          error instanceof ApiError &&
          error.status === 401
        ) {
          setUserProfile(null);
          setSyncStatus('idle');
          setSyncErrorMessage(null);
          resetCollections();
          localRepository.reloadFromStorage();
          setGuestCurrencySymbol(localRepository.getCurrencySymbol());
          setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
          setGuestModeEntered(localRepository.hasGuestData());
          const guestSnapshot = await localRepository.getWorkspaceData();
          applyWorkspaceSnapshot(guestSnapshot);
          refreshGuestSummary();
          return;
        }
        if (
          targetRepo.mode === 'authenticated' &&
          error instanceof ApiError &&
          error.status === 403
        ) {
          const me = await api.getMe().catch(() => ({ user: null }));
          setUserProfile(me.user);
          setSyncStatus('idle');
          setSyncErrorMessage(null);
          resetCollections();
          if (!me.user) {
            localRepository.reloadFromStorage();
            setGuestCurrencySymbol(localRepository.getCurrencySymbol());
            setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
            setGuestModeEntered(localRepository.hasGuestData());
            const guestSnapshot = await localRepository.getWorkspaceData();
            applyWorkspaceSnapshot(guestSnapshot);
            refreshGuestSummary();
          }
          return;
        }
        setErrorBanner(
          error instanceof Error ? error.message : 'Failed to refresh ledger state.'
        );
      }
    },
    [
      applyWorkspaceSnapshot,
      localRepository,
      refreshGuestSummary,
      resetCollections,
    ]
  );

  // Unified post-auth sync flow for all transitions into an approved session
  const syncGuestDataIfPresent = useCallback(async () => {
    if (syncInFlightRef.current) return;

    localRepository.reloadFromStorage();
    const payload = localRepository.getSyncPayload();
    refreshGuestSummary();

    if (!payload || !localRepository.hasGuestData()) {
      setSyncStatus('idle');
      setSyncErrorMessage(null);
      await refreshWorkspaceState(apiRepository);
      return;
    }

    syncInFlightRef.current = true;
    setSyncStatus('syncing');
    setSyncErrorMessage(null);

    try {
      const result = await api.syncGuestData(payload);
      localRepository.clearGuestData();
      refreshGuestSummary();
      setSyncStatus('idle');
      setSyncErrorMessage(null);
      await refreshWorkspaceState(apiRepository);

      if (result.alreadySynced) {
        showToast('Local guest data was already synced.');
      } else if (
        result.accountsImported > 0 ||
        result.entriesImported > 0 ||
        (result.subscriptionsImported ?? 0) > 0
      ) {
        const parts: string[] = [];
        if (result.accountsImported > 0) {
          parts.push(
            `${result.accountsImported} account${result.accountsImported === 1 ? '' : 's'}`
          );
        }
        if (result.entriesImported > 0) {
          parts.push(
            `${result.entriesImported} entr${result.entriesImported === 1 ? 'y' : 'ies'}`
          );
        }
        if ((result.subscriptionsImported ?? 0) > 0) {
          const n = result.subscriptionsImported ?? 0;
          parts.push(`${n} subscription${n === 1 ? '' : 's'}`);
        }
        showToast(`Synced ${parts.join(', ')} to your account.`);
      }
    } catch (error) {
      // Preserve localStorage completely on failure so user can retry or explicitly discard
      const message =
        error instanceof Error
          ? error.message
          : 'Could not sync local guest data to your account.';
      setSyncStatus('error');
      setSyncErrorMessage(message);
      refreshGuestSummary();
      await refreshWorkspaceState(apiRepository);
    } finally {
      syncInFlightRef.current = false;
    }
  }, [apiRepository, localRepository, refreshGuestSummary, refreshWorkspaceState, showToast]);

  const bootstrapSession = useCallback(async () => {
    try {
      const { user } = await api.getMe();
      setUserProfile(user);
      if (user && user.status === 'approved') {
        await syncGuestDataIfPresent();
      } else if (user) {
        // Pending or rejected: block financial data, preserve local guest data untouched
        resetCollections();
        refreshGuestSummary();
      } else {
        // Guest Mode: load local browser ledger
        localRepository.reloadFromStorage();
        setGuestCurrencySymbol(localRepository.getCurrencySymbol());
        setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
        surfaceCorruptedStorageWarningIfNeeded();
        setGuestModeEntered(localRepository.hasGuestData());
        await refreshWorkspaceState(localRepository);
      }
    } catch (error) {
      setUserProfile(null);
      localRepository.reloadFromStorage();
      setGuestCurrencySymbol(localRepository.getCurrencySymbol());
      setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
      surfaceCorruptedStorageWarningIfNeeded();
      setGuestModeEntered(localRepository.hasGuestData());
      await refreshWorkspaceState(localRepository);
      setErrorBanner(
        error instanceof Error ? error.message : 'Could not reach the backend server.'
      );
    } finally {
      setAuthReady(true);
    }
  }, [
    localRepository,
    refreshGuestSummary,
    refreshWorkspaceState,
    resetCollections,
    surfaceCorruptedStorageWarningIfNeeded,
    syncGuestDataIfPresent,
  ]);

  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  // Fetch cached ECB FX rates once on mount (falls back cleanly to static rates offline)
  useEffect(() => {
    let active = true;
    api
      .getFxRates()
      .then((snapshot) => {
        if (active && snapshot && snapshot.rates) {
          setFxRates(snapshot);
        }
      })
      .catch(() => {
        // Retain DEFAULT_FX_RATES_SNAPSHOT fallback
      });
    return () => {
      active = false;
    };
  }, []);

  // Automatically poll every 10s while on the pending approval gate so approval unlocks smoothly
  useEffect(() => {
    if (!authReady || !userProfile || userProfile.status === 'approved') return;
    const interval = window.setInterval(() => {
      void bootstrapSession();
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [authReady, userProfile, bootstrapSession]);

  // Cross-tab localStorage sync in Guest Mode (does not reset open modals)
  useEffect(() => {
    if (!authReady || !isGuestMode) return;
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== GUEST_STORAGE_KEY &&
        event.key !== GUEST_CURRENCY_STORAGE_KEY &&
        event.key !== GUEST_REMINDER_DAYS_STORAGE_KEY
      ) {
        return;
      }
      localRepository.reloadFromStorage();
      setGuestCurrencySymbol(localRepository.getCurrencySymbol());
      setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
      surfaceCorruptedStorageWarningIfNeeded();
      if (localRepository.hasGuestData()) {
        setGuestModeEntered(true);
      }
      if (event.key === null || event.key === GUEST_STORAGE_KEY) {
        void refreshWorkspaceState(localRepository);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [
    authReady,
    isGuestMode,
    localRepository,
    refreshWorkspaceState,
    surfaceCorruptedStorageWarningIfNeeded,
  ]);

  // Guard admin tab if user is not an admin
  useEffect(() => {
    if (activeSection === 'admin' && userProfile?.role !== 'admin') {
      setActiveSection('overview');
    }
  }, [activeSection, userProfile?.role]);

  // Synchronize active workspace view with Family membership status
  useEffect(() => {
    const currentFamilyId = userProfile?.familyId || '';
    const prevFamilyId = prevFamilyIdRef.current;

    if (!currentFamilyId) {
      setWorkspaceView('personal');
    } else if (!prevFamilyId && currentFamilyId) {
      setWorkspaceView('combined');
    }

    prevFamilyIdRef.current = currentFamilyId;
  }, [userProfile?.familyId]);

  // If user has a pendingInviteCode and is approved without a family, guide them to the Family section
  useEffect(() => {
    if (
      userProfile?.status === 'approved' &&
      pendingInviteCode &&
      !userProfile.familyId
    ) {
      setActiveSection('family');
    }
  }, [userProfile?.status, userProfile?.familyId, pendingInviteCode]);

  const handleAuthSuccess = useCallback(
    (user: UserProfile) => {
      setAuthModalOpen(false);
      setAuthModalInitialError(undefined);
      setOauthAuthError(null);
      setOauthAuthMode(undefined);
      setErrorBanner(null);
      setUserProfile(user);
      if (user.status === 'approved') {
        void syncGuestDataIfPresent();
      } else {
        resetCollections();
        refreshGuestSummary();
      }
    },
    [refreshGuestSummary, resetCollections, syncGuestDataIfPresent]
  );

  const handleDiscardLocalGuestData = useCallback(() => {
    localRepository.clearGuestData();
    refreshGuestSummary();
    setSyncStatus('idle');
    setSyncErrorMessage(null);
    showToast('Local guest data was discarded from this browser.');
  }, [localRepository, refreshGuestSummary, showToast]);

  const handleClearGuestData = useCallback(async () => {
    localRepository.clearGuestData();
    resetCollections();
    refreshGuestSummary();
    setGuestModeEntered(true);
    setSearchQuery('');
    setFilterAccountId('ALL');
    setFilterEntryKind('ALL');
    showToast('Cleared all local guest accounts and ledger entries from this browser.');
  }, [localRepository, refreshGuestSummary, resetCollections, showToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUserProfile(null);
      resetCollections();
      resetTransientUiState();
      // Never leak authenticated user data into localStorage.
      // For approved users whose data synced, localStorage is already empty;
      // for pending/rejected users, unsynced pre-registration guest records remain preserved.
      localRepository.reloadFromStorage();
      setGuestCurrencySymbol(localRepository.getCurrencySymbol());
      setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
      if (localRepository.hasGuestData()) {
        setGuestModeEntered(true);
      }
      const guestSnapshot = await localRepository.getWorkspaceData();
      applyWorkspaceSnapshot(guestSnapshot);
      refreshGuestSummary();
    }
  }, [
    resetCollections,
    resetTransientUiState,
    localRepository,
    applyWorkspaceSnapshot,
    refreshGuestSummary,
  ]);

  // Derived combined, mutable, and view-filtered accounts & entries (deduplicated by ID)
  const mutableAccounts = useMemo(
    () => [...personalAccounts, ...familyAccounts],
    [personalAccounts, familyAccounts]
  );

  const mutableAccountIds = useMemo(
    () => new Set(mutableAccounts.map((a) => a.id)),
    [mutableAccounts]
  );

  const familyVisibleAccounts = useMemo(() => {
    const map = new Map<string, FinanceAccount>();
    for (const acc of familyAccounts) map.set(acc.id, acc);
    for (const acc of sharedPersonalAccounts) map.set(acc.id, acc);
    return Array.from(map.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
  }, [familyAccounts, sharedPersonalAccounts]);

  const familyVisibleEntries = useMemo(() => {
    const map = new Map<string, LedgerEntry>();
    for (const ent of familyEntries) map.set(ent.id, ent);
    for (const ent of sharedPersonalEntries) map.set(ent.id, ent);
    return Array.from(map.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
  }, [familyEntries, sharedPersonalEntries]);

  const allAccessibleAccounts = useMemo(() => {
    const map = new Map<string, FinanceAccount>();
    for (const acc of personalAccounts) map.set(acc.id, acc);
    for (const acc of familyAccounts) map.set(acc.id, acc);
    for (const acc of sharedPersonalAccounts) {
      if (!map.has(acc.id)) map.set(acc.id, acc);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
  }, [personalAccounts, familyAccounts, sharedPersonalAccounts]);

  const allAccessibleEntries = useMemo(() => {
    const map = new Map<string, LedgerEntry>();
    for (const ent of personalEntries) map.set(ent.id, ent);
    for (const ent of familyEntries) map.set(ent.id, ent);
    for (const ent of sharedPersonalEntries) {
      if (!map.has(ent.id)) map.set(ent.id, ent);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
  }, [personalEntries, familyEntries, sharedPersonalEntries]);

  const hasFamily = Boolean(userProfile?.familyId);
  const effectiveWorkspaceView: WorkspaceView = hasFamily ? workspaceView : 'personal';

  const visibleAccounts = useMemo(() => {
    if (effectiveWorkspaceView === 'personal') return personalAccounts;
    if (effectiveWorkspaceView === 'family') return familyVisibleAccounts;
    return allAccessibleAccounts;
  }, [effectiveWorkspaceView, personalAccounts, familyVisibleAccounts, allAccessibleAccounts]);

  const visibleEntries = useMemo(() => {
    if (effectiveWorkspaceView === 'personal') return personalEntries;
    if (effectiveWorkspaceView === 'family') return familyVisibleEntries;
    return allAccessibleEntries;
  }, [effectiveWorkspaceView, personalEntries, familyVisibleEntries, allAccessibleEntries]);

  const visibleSubscriptions = useMemo(() => {
    if (effectiveWorkspaceView === 'personal') return personalSubscriptions;
    if (effectiveWorkspaceView === 'family') return familySubscriptions;
    return [...personalSubscriptions, ...familySubscriptions];
  }, [effectiveWorkspaceView, personalSubscriptions, familySubscriptions]);

  const activePrimaryCurrencyCode = useMemo(
    () => resolvePrimaryCurrencyCode(activeCurrencySymbol),
    [activeCurrencySymbol]
  );

  const dueSoonCount = useMemo(
    () =>
      getDueSoonReminders(visibleSubscriptions, {
        todayDate: getTodayDateString(),
        primaryCurrencyCode: activePrimaryCurrencyCode,
        fxRates,
        defaultReminderDays: activeDefaultReminderDays,
      }).length,
    [visibleSubscriptions, activePrimaryCurrencyCode, fxRates, activeDefaultReminderDays]
  );

  // Reset account filter if switching workspace view hides the previously selected account
  useEffect(() => {
    if (
      filterAccountId !== 'ALL' &&
      !visibleAccounts.some((a) => a.id === filterAccountId)
    ) {
      setFilterAccountId('ALL');
    }
  }, [filterAccountId, visibleAccounts]);

  const activeOwnerId = userProfile?.uid ?? GUEST_OWNER_ID;

  const canMutateAccount = useCallback(
    (acc: FinanceAccount) =>
      isGuestMode
        ? acc.scope === 'personal' && acc.ownerId === GUEST_OWNER_ID
        : acc.scope === 'family' || acc.ownerId === userProfile?.uid,
    [isGuestMode, userProfile?.uid]
  );

  const canMutateEntry = useCallback(
    (entry: LedgerEntry) => {
      if (isGuestMode) {
        return entry.scope === 'personal' && entry.ownerId === GUEST_OWNER_ID;
      }
      const ownsPrimary = entry.scope === 'family' || entry.ownerId === userProfile?.uid;
      if (!ownsPrimary) return false;
      // Prevent family collaborators from mutating one leg of another member's Personal<->Family transfer
      if (
        entry.isTransfer &&
        entry.counterpartyAccountId &&
        !mutableAccountIds.has(entry.counterpartyAccountId) &&
        entry.ownerId !== userProfile?.uid
      ) {
        return false;
      }
      return true;
    },
    [isGuestMode, userProfile?.uid, mutableAccountIds]
  );

  // Filtered ledger table rows
  const filteredLedgerEntries = useMemo(() => {
    return visibleEntries.filter((entry) => {
      if (filterAccountId !== 'ALL' && entry.accountId !== filterAccountId) {
        return false;
      }
      if (filterEntryKind === 'deposit' && entry.type !== 'deposit') return false;
      if (filterEntryKind === 'withdrawal' && entry.type !== 'withdrawal') return false;
      if (filterEntryKind === 'transfer' && !entry.isTransfer) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${entry.accountName} ${entry.note} ${entry.counterpartyAccountName} ${entry.createdByName} ${entry.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleEntries, filterAccountId, filterEntryKind, searchQuery]);

  // Totals & Category Breakdown for Active View
  const metrics = useMemo(() => {
    const totalBalance = roundAmount(
      visibleAccounts.reduce((sum, acc) => sum + acc.balance, 0)
    );
    const bankTotal = roundAmount(
      visibleAccounts
        .filter((a) => a.category === 'bank')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const cashTotal = roundAmount(
      visibleAccounts
        .filter((a) => a.category === 'cash')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const savingsTotal = roundAmount(
      visibleAccounts
        .filter((a) => a.category === 'savings')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const personalTotal = roundAmount(
      personalAccounts.reduce((sum, acc) => sum + acc.balance, 0)
    );
    const familyTotal = roundAmount(
      familyVisibleAccounts.reduce((sum, acc) => sum + acc.balance, 0)
    );
    return {
      totalBalance,
      bankTotal,
      cashTotal,
      savingsTotal,
      personalTotal,
      familyTotal,
    };
  }, [visibleAccounts, personalAccounts, familyVisibleAccounts]);

  // =========================================================================
  // MUTATION HANDLERS (ACCOUNTS, ENTRIES, TRANSFERS, FAMILY, ADMIN)
  // =========================================================================

  const handleToggleAccountFamilyVisibility = async (account: FinanceAccount) => {
    if (!isApprovedUser || !userProfile) return;
    if (account.scope !== 'personal' || account.ownerId !== userProfile.uid) return;
    if (!userProfile.familyId) {
      showToast('Join or create a Family workspace first to share a personal account.');
      return;
    }

    const nextVisible = !Boolean(account.visibleToFamily);
    setTogglingAccountId(account.id);
    try {
      await apiRepository.updateAccount(account.id, { visibleToFamily: nextVisible });
      await refreshWorkspaceState(apiRepository);
      showToast(
        nextVisible
          ? `"${account.name}" is now visible to your Family (view-only).`
          : `"${account.name}" is now private to your Personal space.`
      );
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to update account visibility.'
      );
    } finally {
      setTogglingAccountId(null);
    }
  };

  const handleSaveAccount = async (data: {
    id?: string;
    name: string;
    category: AccountCategory;
    scope: WorkspaceScope;
    initialBalance: number;
    visibleToFamily: boolean;
  }) => {
    const resolvedScope: WorkspaceScope = isApprovedUser ? data.scope : 'personal';
    const resolvedVisibility = isApprovedUser ? data.visibleToFamily : false;

    if (data.id) {
      await activeRepository.updateAccount(data.id, {
        name: data.name,
        category: data.category,
        visibleToFamily: resolvedVisibility,
      });
      await refreshWorkspaceState();
      showToast(`Updated account "${data.name}".`);
      return;
    }

    await activeRepository.createAccount({
      name: data.name,
      category: data.category,
      scope: resolvedScope,
      initialBalance: data.initialBalance,
      visibleToFamily: resolvedVisibility,
    });
    await refreshWorkspaceState();
    showToast(`Created account "${data.name}".`);
  };

  const handleDeleteAccount = async (account: FinanceAccount) => {
    await activeRepository.deleteAccount(account.id);
    await refreshWorkspaceState();
    showToast(`Deleted account "${account.name}" and its ledger entries.`);
  };

  const handleSaveEntry = async (data: {
    entryId?: string;
    accountId: string;
    type: 'deposit' | 'withdrawal';
    amount: number;
    date: string;
    note: string;
    targetBalance?: number;
  }) => {
    if (data.entryId) {
      await activeRepository.updateEntry(data.entryId, {
        type: data.type,
        amount: data.amount,
        date: data.date,
        note: data.note,
      });
      await refreshWorkspaceState();
      showToast('Updated ledger entry and reconciled account balance.');
      return;
    }

    const result = await activeRepository.createEntry({
      accountId: data.accountId,
      type: data.type,
      amount: data.amount,
      date: data.date,
      note: data.note,
      targetBalance: data.targetBalance,
    });
    await refreshWorkspaceState();

    if (typeof data.targetBalance === 'number') {
      showToast(
        `Updated "${result.accountName}" to ${formatCurrency(
          result.nextBalance,
          activeCurrencySymbol
        )} (${formatCurrency(
          result.signedDelta,
          activeCurrencySymbol,
          true
        )} ${result.resolvedType === 'deposit' ? 'gain' : 'loss'}).`
      );
    } else {
      showToast(
        `Recorded ${result.resolvedType === 'deposit' ? '+' : '-'}${formatCurrency(
          result.resolvedAmount,
          activeCurrencySymbol
        )} on ${result.accountName}.`
      );
    }
  };

  const handleDeleteEntry = async (entry: LedgerEntry) => {
    await activeRepository.deleteEntry(entry.id);
    await refreshWorkspaceState();
    showToast('Deleted entry and restored account balance.');
  };

  const handleTransfer = async (data: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    note: string;
  }) => {
    const result = await activeRepository.createTransfer(data);
    await refreshWorkspaceState();
    showToast(
      `Transferred ${formatCurrency(
        result.amount,
        activeCurrencySymbol
      )} from ${result.fromName} to ${result.toName}.`
    );
  };

  const handleCreateFamily = async (familyName: string) => {
    if (!isApprovedUser) return;
    const res = await api.createFamily(familyName);
    await refreshWorkspaceState(apiRepository);
    clearPendingInviteCode();
    showToast(
      `Created Family workspace "${res.family.name}" (Invite Code: ${res.family.inviteCode}).`
    );
  };

  const handleJoinFamily = async (inviteCode: string) => {
    if (!isApprovedUser) return;
    const res = await api.joinFamily(inviteCode);
    await refreshWorkspaceState(apiRepository);
    clearPendingInviteCode();
    if (window.location.search.includes('invite=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    showToast(`Joined Family workspace "${res.family.name}".`);
  };

  const handleLeaveFamily = async () => {
    if (!isApprovedUser) return;
    try {
      const res = await api.leaveFamily();
      await refreshWorkspaceState(apiRepository);
      setWorkspaceView('personal');
      showToast(
        res.familyName
          ? `Left Family workspace "${res.familyName}".`
          : 'Left Family workspace.'
      );
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to leave Family workspace.'
      );
    }
  };

  const handleAdminUpdateUser = async (
    targetUid: string,
    status: ApprovalStatus,
    role: UserRole
  ) => {
    if (!isApprovedUser) return;
    try {
      await api.adminUpdateUser(targetUid, status, role);
      await refreshWorkspaceState(apiRepository);
      showToast(`Updated user access (${status.toUpperCase()} · ${role.toUpperCase()}).`);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to update user access.'
      );
    }
  };

  const handleUpdateDisplayName = async (displayName: string) => {
    if (!isApprovedUser) return;
    const res = await api.updateProfile({ displayName });
    setUserProfile(res.user);
    await refreshWorkspaceState(apiRepository);
    showToast('Display name updated.');
  };

  const handleUpdateEmail = async (email: string, currentPassword?: string) => {
    if (!isApprovedUser) return;
    const res = await api.updateEmail({
      email,
      ...(currentPassword !== undefined ? { currentPassword } : {}),
    });
    setUserProfile(res.user);
    await refreshWorkspaceState(apiRepository);
    showToast('Email address updated.');
  };

  const handleUpdatePassword = async (newPassword: string, currentPassword?: string) => {
    if (!isApprovedUser) return;
    const res = await api.updatePassword({
      newPassword,
      ...(currentPassword !== undefined ? { currentPassword } : {}),
    });
    setUserProfile(res.user);
    await refreshWorkspaceState(apiRepository);
    showToast('Password updated. Other active sessions were signed out.');
  };

  const handleUpdateCurrencySymbol = useCallback(
    async (symbol: string): Promise<void> => {
      if (isAuthenticated && userProfile) {
        const res = await api.updatePreferences({ currencySymbol: symbol });
        setUserProfile(res.user);
        showToast(`Display currency updated to ${res.user.currencySymbol}.`);
        return;
      }
      const saved = localRepository.setCurrencySymbol(symbol);
      setGuestCurrencySymbol(saved);
      showToast(`Display currency updated to ${saved}.`);
    },
    [isAuthenticated, localRepository, showToast, userProfile]
  );

  const handleUpdateDefaultReminderDays = useCallback(
    async (days: number): Promise<void> => {
      if (isAuthenticated && userProfile) {
        const res = await api.updatePreferences({ defaultReminderDays: days });
        setUserProfile(res.user);
        showToast(
          `Default reminder lead time updated to ${res.user.defaultReminderDays} day${
            res.user.defaultReminderDays === 1 ? '' : 's'
          }.`
        );
        return;
      }
      const saved = localRepository.setDefaultReminderDays(days);
      setGuestDefaultReminderDays(saved);
      showToast(
        `Default reminder lead time updated to ${saved} day${saved === 1 ? '' : 's'}.`
      );
    },
    [isAuthenticated, localRepository, showToast, userProfile]
  );

  const handleCreateSubscription = async (input: CreateSubscriptionInput) => {
    const resolvedScope: WorkspaceScope = isApprovedUser ? input.scope : 'personal';
    const res = await activeRepository.createSubscription({
      ...input,
      scope: resolvedScope,
    });
    await refreshWorkspaceState();
    showToast(`Added subscription "${res.subscription.name}".`);
  };

  const handleUpdateSubscriptionDirect = async (
    subscriptionId: string,
    input: UpdateSubscriptionInput
  ) => {
    const res = await activeRepository.updateSubscription(subscriptionId, input);
    await refreshWorkspaceState();
    showToast(`Updated subscription "${res.subscription.name}".`);
  };

  const handleConfirmEditScope = async (
    scope: SubscriptionEditScope,
    clearOverrides: boolean
  ) => {
    if (!editScopePending) return;
    const shouldPreserveStartDate =
      scope === 'all' &&
      editScopePending.draft.startDate === editScopePending.occurrenceEffectiveDate;
    const draftToSend: UpdateSubscriptionInput = shouldPreserveStartDate
      ? {
          ...editScopePending.draft,
          startDate: editScopePending.subscription.startDate,
          ...(editScopePending.draft.kind === 'one_off'
            ? { endDate: editScopePending.subscription.startDate }
            : {}),
        }
      : editScopePending.draft;
    const res = await activeRepository.updateSubscription(editScopePending.subscription.id, {
      ...draftToSend,
      editScope: scope,
      occurrenceDate: editScopePending.occurrenceDate,
      clearOverrides,
    });
    await refreshWorkspaceState();
    if (res.splitSubscription) {
      showToast(
        `Split "${editScopePending.subscription.name}" into a new series from ${res.splitSubscription.startDate}.`
      );
    } else {
      showToast(`Updated "${res.subscription.name}".`);
    }
  };

  const handleSubscriptionStatusChange = async (
    subscription: SubscriptionItem,
    status: SubscriptionStatus
  ) => {
    try {
      await activeRepository.updateSubscriptionStatus(subscription.id, { status });
      await refreshWorkspaceState();
      const verb =
        status === 'active' ? 'Resumed' : status === 'paused' ? 'Paused' : 'Cancelled';
      showToast(`${verb} "${subscription.name}".`);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to update subscription status.'
      );
    }
  };

  const handleSkipOccurrence = async (occurrence: SubscriptionOccurrence) => {
    try {
      await activeRepository.upsertSubscriptionOverride(occurrence.subscriptionId, {
        originalDate: occurrence.originalDate,
        action: 'skip',
      });
      await refreshWorkspaceState();
      showToast(`Skipped "${occurrence.subscription.name}" on ${occurrence.originalDate}.`);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to skip occurrence.');
    }
  };

  const handleRestoreOverride = async (subscriptionId: string, originalDate: string) => {
    try {
      await activeRepository.deleteSubscriptionOverride(subscriptionId, originalDate);
      await refreshWorkspaceState();
      showToast(`Restored scheduled occurrence on ${originalDate}.`);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to restore occurrence.');
    }
  };

  const handleConfirmSnooze = async (
    subscriptionId: string,
    originalDate: string,
    overrideDate: string,
    overrideNote?: string
  ) => {
    await activeRepository.upsertSubscriptionOverride(subscriptionId, {
      originalDate,
      action: 'modify',
      overrideDate,
      ...(overrideNote !== undefined ? { overrideNote } : {}),
    });
    await refreshWorkspaceState();
    showToast(`Moved due date to ${overrideDate}.`);
  };

  const handleDeleteSubscription = async (subscription: SubscriptionItem) => {
    await activeRepository.deleteSubscription(subscription.id);
    await refreshWorkspaceState();
    showToast(`Deleted subscription "${subscription.name}".`);
  };

  const handleDeleteUserAccount = async () => {
    if (!isApprovedUser) return;
    await api.deleteUserAccount();
    localRepository.clearGuestData();
    localRepository.reloadFromStorage();
    setGuestCurrencySymbol(localRepository.getCurrencySymbol());
    setGuestDefaultReminderDays(localRepository.getDefaultReminderDays());
    setUserProfile(null);
    resetCollections();
    resetTransientUiState();
    refreshGuestSummary();
  };

  // =========================================================================
  // RENDER GATES (LOADING, PENDING APPROVAL, FIRST-VISIT WELCOME)
  // =========================================================================

  if (entryGate === 'loading') {
    return (
      <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex items-center justify-center p-6">
        <div className="bg-white border border-[#E5E0D8] px-8 py-6 text-center">
          <div className="font-display text-lg font-semibold mb-1">FinTrack</div>
          <div className="text-xs text-[#57534E] font-mono">
            Verifying security credentials &amp; ledger state...
          </div>
        </div>
      </div>
    );
  }

  if (entryGate === 'approval_gate' && userProfile) {
    return (
      <ApprovalGateScreen
        profile={userProfile}
        guestSummary={guestSummary}
        currencySymbol={activeCurrencySymbol}
        onRefreshProfile={bootstrapSession}
        onSignOut={handleSignOut}
      />
    );
  }

  if (entryGate === 'welcome') {
    return (
      <WelcomeEntryScreen
        guestSummary={guestSummary}
        pendingInviteCode={pendingInviteCode}
        currencySymbol={activeCurrencySymbol}
        initialMode={oauthAuthMode}
        initialError={oauthAuthError ?? undefined}
        noticeMessage={errorBanner}
        onDismissNotice={() => setErrorBanner(null)}
        onClearInitialError={() => {
          setOauthAuthError(null);
          setOauthAuthMode(undefined);
        }}
        onContinueAsGuest={handleEnterGuestMode}
        onAuthSuccess={handleAuthSuccess}
      />
    );
  }

  const pendingApprovalsCount = allUsers.filter((u) => u.status === 'pending').length;
  const isSoleAdminWithOtherUsers =
    userProfile?.role === 'admin' &&
    allUsers.length > 1 &&
    allUsers.filter((u) => u.role === 'admin' && u.status === 'approved').length <= 1;

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col">
      {/* COMPLIANT 3-ZONE TOP BAR CONTRACT */}
      <header className="w-full bg-white border-b border-[#E5E0D8] px-6 py-4 flex items-center justify-between gap-8 sticky top-0 z-30">
        {/* Zone 1: Brand Title (Single text element) */}
        <a
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            setActiveSection('overview');
          }}
          className="font-display text-lg font-semibold tracking-tight text-[#18181B] whitespace-nowrap shrink-0"
        >
          FinTrack
        </a>

        {/* Zone 2: 4 Concise Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E]">
          <button
            type="button"
            onClick={() => setActiveSection('overview')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
              activeSection === 'overview'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('ledger')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
              activeSection === 'ledger'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            Accounts &amp; Ledger
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('subscriptions')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 inline-flex items-center gap-1.5 ${
              activeSection === 'subscriptions'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            <span>Subscriptions</span>
            {dueSoonCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] leading-none font-mono font-semibold bg-[#0F5338] text-white rounded-full">
                {dueSoonCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('family')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
              activeSection === 'family'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            Family Space
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('profile')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
              activeSection === 'profile'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            User Panel
          </button>
          {userProfile?.role === 'admin' && (
            <button
              type="button"
              onClick={() => setActiveSection('admin')}
              className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
                activeSection === 'admin'
                  ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                  : ''
              }`}
            >
              {pendingApprovalsCount > 0
                ? `Admin Gate (${pendingApprovalsCount})`
                : 'Admin Gate'}
            </button>
          )}
        </nav>

        {/* Zone 3: 1 Primary Action Button */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (mutableAccounts.length === 0) {
                setEditingAccount(null);
                setAccountModalDefaultScope(
                  effectiveWorkspaceView === 'family' && hasFamily ? 'family' : 'personal'
                );
                setAccountModalOpen(true);
              } else {
                const defaultMutable =
                  visibleAccounts.find((a) => canMutateAccount(a)) || mutableAccounts[0];
                setEditingEntry(null);
                setEntryModalDefaultAccount(defaultMutable?.id);
                setEntryModalMode('deposit');
                setEntryModalOpen(true);
              }
            }}
            className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            + Log Entry
          </button>
        </div>
      </header>

      {/* Mobile Section Navigation Bar */}
      <div className="md:hidden bg-white border-b border-[#E5E0D8] px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-[#57534E]">
        <button
          type="button"
          onClick={() => setActiveSection('overview')}
          className={`py-1 whitespace-nowrap shrink-0 ${
            activeSection === 'overview' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          Dashboard
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('ledger')}
          className={`py-1 whitespace-nowrap shrink-0 ${
            activeSection === 'ledger' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          Accounts &amp; Ledger
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('subscriptions')}
          className={`py-1 whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
            activeSection === 'subscriptions' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          <span>Subscriptions</span>
          {dueSoonCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] leading-none font-mono font-semibold bg-[#0F5338] text-white rounded-full">
              {dueSoonCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('family')}
          className={`py-1 whitespace-nowrap shrink-0 ${
            activeSection === 'family' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          Family Space
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('profile')}
          className={`py-1 whitespace-nowrap shrink-0 ${
            activeSection === 'profile' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          User Panel
        </button>
        {userProfile?.role === 'admin' && (
          <button
            type="button"
            onClick={() => setActiveSection('admin')}
            className={`py-1 whitespace-nowrap shrink-0 ${
              activeSection === 'admin' ? 'text-[#0F5338] font-semibold' : ''
            }`}
          >
            Admin Gate ({pendingApprovalsCount})
          </button>
        )}
      </div>

      {/* Guest Mode Banner (unauthenticated) or Sync Status Banner (approved user) */}
      {isGuestMode && (
        <GuestModeBanner
          guestSummary={guestSummary}
          onOpenAuth={(mode) => openAuthModal(mode)}
        />
      )}
      {isApprovedUser && (
        <SyncStatusBanner
          status={syncStatus}
          errorMessage={syncErrorMessage}
          guestSummary={guestSummary}
          onRetrySync={syncGuestDataIfPresent}
          onDiscardLocalData={handleDiscardLocalGuestData}
        />
      )}

      {/* Toast Feedback Banner */}
      {toastMessage && (
        <div className="bg-[#18181B] text-white px-6 py-2.5 text-xs flex items-center justify-between">
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-[#E5E0D8] hover:text-white ml-4 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error Feedback Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="bg-[#FEE2E2] border-b border-[#B91C1C]/30 text-[#B91C1C] px-6 py-2.5 text-xs flex items-center justify-between"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[#B91C1C] hover:underline ml-4 font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* MAIN WORKSPACE CANVAS */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Workspace Toolbar: View Switcher (Personal | Family | Combined) & Secondary Actions */}
        <section className="bg-white border border-[#E5E0D8] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div>
              <div className="text-xs text-[#57534E] mb-1">Active View Scope</div>
              {/* View Switcher: Personal only when solo; Personal | Family | Combined when in a family */}
              <div className="inline-flex items-center gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8]">
                {(
                  (hasFamily
                    ? [
                        { id: 'personal', label: 'Personal' },
                        { id: 'family', label: 'Family' },
                        { id: 'combined', label: 'Combined' },
                      ]
                    : [{ id: 'personal', label: 'Personal' }]) as {
                    id: WorkspaceView;
                    label: string;
                  }[]
                ).map((view) => (
                  <button
                    key={view.id}
                    type="button"
                    onClick={() => setWorkspaceView(view.id)}
                    className={`px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      effectiveWorkspaceView === view.id
                        ? 'bg-[#18181B] text-white'
                        : 'text-[#57534E] hover:text-[#18181B]'
                    }`}
                  >
                    {view.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="hidden sm:block h-8 w-px bg-[#E5E0D8] mx-1" />

            <div className="text-xs text-[#57534E] space-y-0.5">
              {isGuestMode ? (
                <div>
                  <span className="font-medium text-[#18181B]">Guest Mode</span>
                  <span> · Saved locally in this browser</span>
                </div>
              ) : (
                <div>
                  Signed in as{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('profile')}
                    title="Open User Panel"
                    className="font-medium text-[#18181B] hover:underline cursor-pointer"
                  >
                    {userProfile.displayName}
                  </button>
                  <span> · </span>
                  <span className="font-mono">{userProfile.email}</span>
                </div>
              )}
              <div>
                <span>Personal: {formatCurrency(metrics.personalTotal, activeCurrencySymbol)}</span>
                {hasFamily && (
                  <>
                    <span> · </span>
                    <span>Family: {formatCurrency(metrics.familyTotal, activeCurrencySymbol)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEditingAccount(null);
                setAccountModalDefaultScope(
                  effectiveWorkspaceView === 'family' && hasFamily ? 'family' : 'personal'
                );
                setAccountModalOpen(true);
              }}
              className="px-3.5 py-2 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 text-[#0F5338]" />
              <span>New Account</span>
            </button>

            <button
              type="button"
              disabled={mutableAccounts.length < 2}
              onClick={() => {
                const defaultMutable =
                  visibleAccounts.find((a) => canMutateAccount(a)) || mutableAccounts[0];
                setTransferDefaultFromId(defaultMutable?.id);
                setTransferModalOpen(true);
              }}
              className="px-3.5 py-2 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F5338]" />
              <span>Transfer</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrencyModalOpen(true)}
              className="px-3.5 py-2 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Coins className="w-3.5 h-3.5 text-[#0F5338]" />
              <span>
                Currency: <span className="font-mono font-semibold">{activeCurrencySymbol}</span>
              </span>
            </button>

            {isGuestMode ? (
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="px-3.5 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In / Sync</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void handleSignOut();
                }}
                className="px-3 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </section>

        {/* Pending Invite Banner if user opened an invite link */}
        {pendingInviteCode && !hasFamily && (
          <section className="bg-[#F3F0EA] border border-[#0F5338] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-[#18181B]">
              You opened a Family invitation link for code{' '}
              <span className="font-mono font-semibold text-[#0F5338]">{pendingInviteCode}</span>.
              {isGuestMode
                ? ' Sign in or create an account to join this shared Family workspace.'
                : ' Join now to access shared family accounts.'}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isGuestMode ? (
                <button
                  type="button"
                  onClick={() => openAuthModal('signup')}
                  className="px-3 py-1.5 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  Sign In / Create Account
                </button>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await handleJoinFamily(pendingInviteCode);
                    } catch (error) {
                      setErrorBanner(
                        error instanceof Error
                          ? error.message
                          : 'Could not join Family workspace.'
                      );
                    }
                  }}
                  className="px-3 py-1.5 bg-[#0F5338] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  Join Family {pendingInviteCode}
                </button>
              )}
              <button
                type="button"
                onClick={clearPendingInviteCode}
                className="px-2.5 py-1.5 text-xs text-[#57534E] hover:text-[#18181B] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </section>
        )}

        {/* SECTION 1: DASHBOARD OVERVIEW */}
        {activeSection === 'overview' && (
          <div className="space-y-8">
            {/* Total Balance & Asset Breakdown Strip */}
            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="text-xs text-[#57534E] mb-2">
                  {effectiveWorkspaceView === 'personal'
                    ? 'Personal Net Balance'
                    : effectiveWorkspaceView === 'family'
                    ? 'Family Shared Balance'
                    : 'Combined Total Balance'}
                </div>
                <div className="font-mono text-3xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatCurrency(metrics.totalBalance, activeCurrencySymbol)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.length} Active Account{visibleAccounts.length === 1 ? '' : 's'} ·{' '}
                  {visibleEntries.length} Ledger Entr{visibleEntries.length === 1 ? 'y' : 'ies'}
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Bank Accounts</span>
                  <Landmark className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatCurrency(metrics.bankTotal, activeCurrencySymbol)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.filter((a) => a.category === 'bank').length} Checking / Bank
                  Account(s)
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Cash Savings</span>
                  <Wallet className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatCurrency(metrics.cashTotal, activeCurrencySymbol)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.filter((a) => a.category === 'cash').length} Physical Cash
                  Account(s)
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Savings Vaults</span>
                  <Building2 className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatCurrency(metrics.savingsTotal, activeCurrencySymbol)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.filter((a) => a.category === 'savings').length} Reserve / Savings
                  Account(s)
                </div>
              </div>
            </section>

            {/* Recharts Analytics Graphs */}
            <AnalyticsCharts
              accounts={visibleAccounts}
              entries={visibleEntries}
              activeView={effectiveWorkspaceView}
              currencySymbol={activeCurrencySymbol}
            />

            {/* Account Breakdown & Recent Entries Grid */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Account Breakdown Card */}
              <div className="lg:col-span-5 bg-white border border-[#E5E0D8] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-4">
                    <div>
                      <div className="text-xs text-[#57534E]">
                        Account Breakdown
                      </div>
                      <h2 className="font-display text-lg font-semibold text-[#18181B]">
                        Accounts in View ({visibleAccounts.length})
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAccount(null);
                        setAccountModalDefaultScope(
                          effectiveWorkspaceView === 'family' && hasFamily
                            ? 'family'
                            : 'personal'
                        );
                        setAccountModalOpen(true);
                      }}
                      className="px-3 py-1.5 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-xs font-medium text-[#18181B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#0F5338]" />
                      <span>Add Account</span>
                    </button>
                  </div>

                  {visibleAccounts.length === 0 ? (
                    <div className="py-10 text-center">
                      <p className="text-sm text-[#57534E] mb-4">
                        {effectiveWorkspaceView === 'family' && !hasFamily
                          ? 'You have not joined a Family workspace yet.'
                          : 'No accounts exist in this view yet.'}
                      </p>
                      {effectiveWorkspaceView === 'family' && !hasFamily ? (
                        <button
                          type="button"
                          onClick={() => setActiveSection('family')}
                          className="px-4 py-2 bg-[#0F5338] text-white text-xs font-medium cursor-pointer"
                        >
                          Create or Join a Family Workspace
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccount(null);
                            setAccountModalDefaultScope(
                              effectiveWorkspaceView === 'family' && hasFamily
                                ? 'family'
                                : 'personal'
                            );
                            setAccountModalOpen(true);
                          }}
                          className="px-4 py-2 bg-[#0F5338] text-white text-xs font-medium cursor-pointer"
                        >
                          Create First Account
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E0D8]">
                      {visibleAccounts.map((acc) => {
                        const isMutable = canMutateAccount(acc);
                        const isOwnPersonal =
                          isApprovedUser &&
                          acc.scope === 'personal' &&
                          acc.ownerId === userProfile?.uid;
                        const isSharedPersonal = acc.scope === 'personal' && Boolean(acc.visibleToFamily);
                        const sharePct =
                          metrics.totalBalance > 0 && acc.balance > 0
                            ? Math.min(
                                100,
                                Math.round((acc.balance / metrics.totalBalance) * 100)
                              )
                            : 0;
                        return (
                          <div key={acc.id} className="py-3.5 first:pt-0 last:pb-0">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[#18181B]">
                                  {acc.name}
                                </div>
                                <div className="text-xs text-[#57534E] mt-0.5">
                                  <span className="capitalize">
                                    {acc.category === 'bank'
                                      ? 'Bank Account'
                                      : acc.category === 'cash'
                                      ? 'Cash Savings'
                                      : 'Savings Vault'}
                                  </span>
                                  <span> · </span>
                                  {!isMutable ? (
                                    <span>
                                      Shared by {acc.ownerName || 'Family Member'} · View-Only
                                    </span>
                                  ) : (
                                    <span className="capitalize">
                                      {acc.scope === 'personal' && isSharedPersonal
                                        ? 'Personal (Visible to Family)'
                                        : `${acc.scope} Space`}
                                    </span>
                                  )}
                                  {metrics.totalBalance > 0 && acc.balance > 0 && (
                                    <>
                                      <span> · </span>
                                      <span className="font-mono">{sharePct}%</span>
                                    </>
                                  )}
                                </div>

                                {isOwnPersonal && (
                                  <div className="mt-2 flex items-center gap-2">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={isSharedPersonal}
                                      disabled={!hasFamily || togglingAccountId === acc.id}
                                      onClick={() => handleToggleAccountFamilyVisibility(acc)}
                                      title={
                                        hasFamily
                                          ? 'Toggle view-only visibility in your Family workspace'
                                          : 'Join or create a Family workspace first'
                                      }
                                      className={`relative inline-flex h-4 w-8 shrink-0 items-center transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                        isSharedPersonal ? 'bg-[#0F5338]' : 'bg-[#D6D3CD]'
                                      }`}
                                    >
                                      <span className="sr-only">Visible to Family</span>
                                      <span
                                        className={`inline-block h-3 w-3 bg-white transition-transform duration-150 ${
                                          isSharedPersonal ? 'translate-x-4' : 'translate-x-0.5'
                                        }`}
                                      />
                                    </button>
                                    <span className="text-xs text-[#57534E]">
                                      {togglingAccountId === acc.id
                                        ? 'Updating...'
                                        : !hasFamily
                                        ? 'Private (Join Family to share)'
                                        : isSharedPersonal
                                        ? 'Visible to Family'
                                        : 'Private'}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <div className="text-right shrink-0">
                                <div
                                  className={`font-mono text-sm font-semibold tabular-nums ${
                                    acc.balance < 0 ? 'text-[#B91C1C]' : 'text-[#18181B]'
                                  }`}
                                >
                                  {formatCurrency(acc.balance, activeCurrencySymbol)}
                                </div>
                                {isMutable ? (
                                  <div className="inline-flex items-center gap-2 mt-1">
                                    <button
                                      type="button"
                                      title="Add Deposit (+)"
                                      onClick={() => {
                                        setEditingEntry(null);
                                        setEntryModalDefaultAccount(acc.id);
                                        setEntryModalMode('deposit');
                                        setEntryModalOpen(true);
                                      }}
                                      className="text-xs font-mono text-[#15803D] hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      +Add
                                    </button>
                                    <span className="text-[#E5E0D8]">/</span>
                                    <button
                                      type="button"
                                      title="Subtract Withdrawal (-)"
                                      onClick={() => {
                                        setEditingEntry(null);
                                        setEntryModalDefaultAccount(acc.id);
                                        setEntryModalMode('withdrawal');
                                        setEntryModalOpen(true);
                                      }}
                                      className="text-xs font-mono text-[#B91C1C] hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      -Sub
                                    </button>
                                    <span className="text-[#E5E0D8]">/</span>
                                    <button
                                      type="button"
                                      title="Set New Balance (=)"
                                      onClick={() => {
                                        setEditingEntry(null);
                                        setEntryModalDefaultAccount(acc.id);
                                        setEntryModalMode('set_balance');
                                        setEntryModalOpen(true);
                                      }}
                                      className="text-xs font-mono text-[#0F5338] hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      =Set
                                    </button>
                                    <span className="text-[#E5E0D8]">/</span>
                                    <button
                                      type="button"
                                      title="Edit Account"
                                      onClick={() => {
                                        setEditingAccount(acc);
                                        setAccountModalOpen(true);
                                      }}
                                      className="text-xs text-[#57534E] hover:text-[#18181B] cursor-pointer whitespace-nowrap"
                                    >
                                      Edit
                                    </button>
                                  </div>
                                ) : (
                                  <div className="text-xs text-[#57534E] mt-1 font-mono">
                                    View-Only
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {visibleAccounts.length > 0 && (
                  <div className="pt-4 mt-4 border-t border-[#E5E0D8] flex items-center justify-between text-xs">
                    <span className="text-[#57534E]">Total Across Listed Accounts</span>
                    <span className="font-mono font-semibold tabular-nums text-[#18181B]">
                      {formatCurrency(metrics.totalBalance, activeCurrencySymbol)}
                    </span>
                  </div>
                )}
              </div>

              {/* Recent Ledger Activity Card */}
              <div className="lg:col-span-7 bg-white border border-[#E5E0D8] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-4">
                    <div>
                      <div className="text-xs text-[#57534E]">
                        Chronological Movements
                      </div>
                      <h2 className="font-display text-lg font-semibold text-[#18181B]">
                        Recent Ledger Entries
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveSection('ledger')}
                      className="text-xs font-medium text-[#0F5338] hover:underline cursor-pointer"
                    >
                      View Full Ledger ({visibleEntries.length}) →
                    </button>
                  </div>

                  {visibleEntries.length === 0 ? (
                    <div className="py-10 text-center">
                      <p className="text-sm text-[#57534E] mb-4">
                        No deposits, withdrawals, or transfers logged in this view yet.
                      </p>
                      {mutableAccounts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const defaultMutable =
                              visibleAccounts.find((a) => canMutateAccount(a)) ||
                              mutableAccounts[0];
                            setEditingEntry(null);
                            setEntryModalDefaultAccount(defaultMutable?.id);
                            setEntryModalMode('deposit');
                            setEntryModalOpen(true);
                          }}
                          className="px-4 py-2 bg-[#0F5338] text-white text-xs font-medium cursor-pointer"
                        >
                          Log First Entry
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E0D8]">
                      {visibleEntries.slice(0, 8).map((entry) => {
                        const signed = getEntrySignedDelta(entry);
                        const isPositive = signed > 0;
                        const isEditable = canMutateEntry(entry);
                        return (
                          <div
                            key={entry.id}
                            className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[#18181B] truncate">
                                {entry.note ||
                                  (entry.isTransfer
                                    ? entry.type === 'transfer_out'
                                      ? `Transfer to ${entry.counterpartyAccountName}`
                                      : `Transfer from ${entry.counterpartyAccountName}`
                                    : entry.type === 'deposit'
                                    ? 'Deposit'
                                    : 'Withdrawal')}
                              </div>
                              <div className="text-xs text-[#57534E] mt-0.5">
                                <span>{entry.accountName}</span>
                                <span> · </span>
                                <span className="capitalize">
                                  {entry.scope === 'personal' && entry.ownerId !== activeOwnerId
                                    ? `Shared by ${entry.createdByName} · View-Only`
                                    : !isEditable
                                    ? `${entry.scope} · Managed by ${entry.createdByName}`
                                    : entry.scope}
                                </span>
                                <span> · </span>
                                <span className="font-mono">{formatDateDisplay(entry.date)}</span>
                                {entry.isTransfer && (
                                  <>
                                    <span> · </span>
                                    <span>Internal Transfer</span>
                                  </>
                                )}
                                {entry.scope === 'family' && (
                                  <>
                                    <span> · </span>
                                    <span>by {entry.createdByName}</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              <span
                                className={`font-mono text-sm font-semibold tabular-nums ${
                                  isPositive ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {formatCurrency(signed, activeCurrencySymbol, true)}
                              </span>
                              {isEditable ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    title="Edit Entry"
                                    onClick={() => {
                                      setEditingEntry(entry);
                                      setEntryModalOpen(true);
                                    }}
                                    className="p-1 text-[#57534E] hover:text-[#18181B] cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete Entry"
                                    onClick={() => setDeleteTarget({ kind: 'entry', entry })}
                                    className="p-1 text-[#57534E] hover:text-[#B91C1C] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-mono text-[#57534E]">View-Only</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* SECTION 2: ACCOUNTS & FULL LEDGER */}
        {activeSection === 'ledger' && (
          <div className="space-y-8">
            {/* Accounts Management Table */}
            <section className="bg-white border border-[#E5E0D8] p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E5E0D8] mb-5">
                <div>
                  <div className="text-xs text-[#57534E] mb-1">
                    Personal &amp; Shared Family Accounts
                  </div>
                  <h2 className="font-display text-xl font-semibold text-[#18181B]">
                    Managed Accounts ({visibleAccounts.length})
                  </h2>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={mutableAccounts.length < 2}
                    onClick={() => {
                      const defaultMutable =
                        visibleAccounts.find((a) => canMutateAccount(a)) || mutableAccounts[0];
                      setTransferDefaultFromId(defaultMutable?.id);
                      setTransferModalOpen(true);
                    }}
                    className="px-3.5 py-2 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F5338]" />
                    <span>Transfer Between Accounts</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAccount(null);
                      setAccountModalDefaultScope(
                        effectiveWorkspaceView === 'family' && hasFamily
                          ? 'family'
                          : 'personal'
                      );
                      setAccountModalOpen(true);
                    }}
                    className="px-3.5 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Account</span>
                  </button>
                </div>
              </div>

              {visibleAccounts.length === 0 ? (
                <div className="py-8 text-center text-sm text-[#57534E]">
                  No accounts found in the selected view. Click &ldquo;Create Account&rdquo; to add
                  a Bank Account or Cash Savings reserve.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E0D8] text-xs text-[#57534E]">
                        <th className="py-3 pr-4 font-medium">Account Name</th>
                        <th className="py-3 px-4 font-medium">Category &amp; Workspace</th>
                        <th className="py-3 px-4 font-medium">Family Visibility</th>
                        <th className="py-3 px-4 font-medium text-right">Current Balance</th>
                        <th className="py-3 pl-4 font-medium text-right">Quick Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D8] text-sm">
                      {visibleAccounts.map((acc) => {
                        const isMutable = canMutateAccount(acc);
                        const isOwnPersonal =
                          isApprovedUser &&
                          acc.scope === 'personal' &&
                          acc.ownerId === userProfile?.uid;
                        const isSharedPersonal = acc.scope === 'personal' && Boolean(acc.visibleToFamily);
                        return (
                          <tr key={acc.id} className="hover:bg-[#FAF8F5] transition-colors">
                            <td className="py-3.5 pr-4 font-semibold text-[#18181B]">{acc.name}</td>
                            <td className="py-3.5 px-4 text-xs text-[#57534E]">
                              <span className="capitalize">
                                {acc.category === 'bank'
                                  ? 'Bank Account'
                                  : acc.category === 'cash'
                                  ? 'Cash Savings'
                                  : 'Savings Vault'}
                              </span>
                              <span> · </span>
                              <span className="capitalize">
                                {!isMutable
                                  ? `Shared by ${acc.ownerName || 'Family Member'}`
                                  : `${acc.scope} Space`}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-xs">
                              {isGuestMode ? (
                                <span className="text-[#57534E]">Local Only (Guest)</span>
                              ) : isOwnPersonal ? (
                                <div className="inline-flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={isSharedPersonal}
                                    disabled={!hasFamily || togglingAccountId === acc.id}
                                    onClick={() => handleToggleAccountFamilyVisibility(acc)}
                                    title={
                                      hasFamily
                                        ? 'Toggle view-only visibility in your Family workspace'
                                        : 'Join or create a Family workspace first'
                                    }
                                    className={`relative inline-flex h-5 w-9 shrink-0 items-center transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                      isSharedPersonal ? 'bg-[#0F5338]' : 'bg-[#D6D3CD]'
                                    }`}
                                  >
                                    <span className="sr-only">Visible to Family</span>
                                    <span
                                      className={`inline-block h-3.5 w-3.5 bg-white transition-transform duration-150 ${
                                        isSharedPersonal ? 'translate-x-5' : 'translate-x-0.5'
                                      }`}
                                    />
                                  </button>
                                  <span
                                    className={
                                      isSharedPersonal
                                        ? 'text-[#0F5338] font-medium'
                                        : 'text-[#57534E]'
                                    }
                                  >
                                    {togglingAccountId === acc.id
                                      ? 'Updating...'
                                      : !hasFamily
                                      ? 'Private (No Family)'
                                      : isSharedPersonal
                                      ? 'Visible to Family'
                                      : 'Private'}
                                  </span>
                                </div>
                              ) : acc.scope === 'family' ? (
                                <span className="text-[#57534E]">Shared Collaborator</span>
                              ) : (
                                <span className="text-[#57534E] font-mono">View-Only</span>
                              )}
                            </td>
                            <td
                              className={`py-3.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                acc.balance < 0 ? 'text-[#B91C1C]' : 'text-[#18181B]'
                              }`}
                            >
                              {formatCurrency(acc.balance, activeCurrencySymbol)}
                            </td>
                            <td className="py-3.5 pl-4 text-right">
                              {isMutable ? (
                                <div className="inline-flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingEntry(null);
                                      setEntryModalDefaultAccount(acc.id);
                                      setEntryModalMode('deposit');
                                      setEntryModalOpen(true);
                                    }}
                                    className="px-2.5 py-1 bg-[#DCFCE7] text-[#15803D] text-xs font-mono font-medium hover:bg-[#15803D] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    + Deposit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingEntry(null);
                                      setEntryModalDefaultAccount(acc.id);
                                      setEntryModalMode('withdrawal');
                                      setEntryModalOpen(true);
                                    }}
                                    className="px-2.5 py-1 bg-[#FEE2E2] text-[#B91C1C] text-xs font-mono font-medium hover:bg-[#B91C1C] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    - Withdraw
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingEntry(null);
                                      setEntryModalDefaultAccount(acc.id);
                                      setEntryModalMode('set_balance');
                                      setEntryModalOpen(true);
                                    }}
                                    className="px-2.5 py-1 bg-[#FAF8F5] border border-[#E5E0D8] text-[#18181B] text-xs font-mono font-medium hover:bg-[#18181B] hover:text-white hover:border-[#18181B] transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    = Set Balance
                                  </button>
                                  <button
                                    type="button"
                                    title="Edit Account"
                                    onClick={() => {
                                      setEditingAccount(acc);
                                      setAccountModalOpen(true);
                                    }}
                                    className="p-1.5 text-[#57534E] hover:text-[#18181B] cursor-pointer"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete Account"
                                    onClick={() => setDeleteTarget({ kind: 'account', account: acc })}
                                    className="p-1.5 text-[#57534E] hover:text-[#B91C1C] cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-mono text-[#57534E]">
                                  View-Only
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Full Filterable Ledger Table */}
            <section className="bg-white border border-[#E5E0D8] p-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#E5E0D8] mb-5">
                <div>
                  <div className="text-xs text-[#57534E] mb-1">
                    Complete Transaction History · Add, Subtract, Edit &amp; Delete
                  </div>
                  <h2 className="font-display text-xl font-semibold text-[#18181B]">
                    Ledger Entries ({filteredLedgerEntries.length})
                  </h2>
                </div>

                {/* Search & Filters */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search note, account, date..."
                      className="pl-8 pr-3 py-1.5 bg-[#FAF8F5] border border-[#E5E0D8] text-xs text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                    />
                  </div>

                  <select
                    value={filterAccountId}
                    onChange={(e) => setFilterAccountId(e.target.value)}
                    className="px-3 py-1.5 bg-[#FAF8F5] border border-[#E5E0D8] text-xs text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                  >
                    <option value="ALL">All Accounts in View</option>
                    {visibleAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.scope})
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8]">
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'deposit', label: 'Deposits (+)' },
                        { id: 'withdrawal', label: 'Withdrawals (-)' },
                        { id: 'transfer', label: 'Transfers' },
                      ] as const
                    ).map((kind) => (
                      <button
                        key={kind.id}
                        type="button"
                        onClick={() => setFilterEntryKind(kind.id)}
                        className={`px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          filterEntryKind === kind.id
                            ? 'bg-[#18181B] text-white'
                            : 'text-[#57534E] hover:text-[#18181B]'
                        }`}
                      >
                        {kind.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredLedgerEntries.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#57534E]">
                  No ledger entries match the active filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E0D8] text-xs text-[#57534E]">
                        <th className="py-3 pr-4 font-medium">Date</th>
                        <th className="py-3 px-4 font-medium">Account &amp; Scope</th>
                        <th className="py-3 px-4 font-medium">Note &amp; Classification</th>
                        <th className="py-3 px-4 font-medium">Recorded By</th>
                        <th className="py-3 px-4 font-medium text-right">Amount</th>
                        <th className="py-3 pl-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D8] text-sm">
                      {filteredLedgerEntries.map((entry) => {
                        const signed = getEntrySignedDelta(entry);
                        const isPos = signed > 0;
                        const isEditable = canMutateEntry(entry);
                        return (
                          <tr key={entry.id} className="hover:bg-[#FAF8F5] transition-colors">
                            <td className="py-3 pr-4 font-mono text-xs text-[#18181B] tabular-nums whitespace-nowrap">
                              {formatDateDisplay(entry.date)}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              <span className="font-semibold text-[#18181B]">
                                {entry.accountName}
                              </span>
                              <span className="text-[#57534E]"> · </span>
                              <span className="text-[#57534E] capitalize">
                                {entry.scope === 'personal' && entry.ownerId !== activeOwnerId
                                  ? 'Shared Personal (View-Only)'
                                  : !isEditable
                                  ? `${entry.scope} (Owner-Managed Transfer)`
                                  : entry.scope}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#18181B]">
                              <div>
                                {entry.note ||
                                  (entry.isTransfer
                                    ? entry.type === 'transfer_out'
                                      ? `Transfer to ${entry.counterpartyAccountName}`
                                      : `Transfer from ${entry.counterpartyAccountName}`
                                    : entry.type === 'deposit'
                                    ? 'Deposit'
                                    : 'Withdrawal')}
                              </div>
                              <div className="text-[#57534E] mt-0.5">
                                {entry.isTransfer
                                  ? `Internal Transfer · Counterparty: ${entry.counterpartyAccountName}`
                                  : entry.type === 'deposit'
                                  ? 'Deposit (+)'
                                  : 'Withdrawal (-)'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#57534E]">
                              {entry.createdByName}
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                isPos ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {formatCurrency(signed, activeCurrencySymbol, true)}
                            </td>
                            <td className="py-3 pl-4 text-right whitespace-nowrap">
                              {isEditable ? (
                                <div className="inline-flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingEntry(entry);
                                      setEntryModalOpen(true);
                                    }}
                                    className="px-2 py-1 text-xs text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget({ kind: 'entry', entry })}
                                    className="px-2 py-1 text-xs text-[#B91C1C] hover:bg-[#FEE2E2] border border-[#E5E0D8] bg-white cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-mono text-[#57534E]">View-Only</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* SECTION 2B: SUBSCRIPTION CALENDAR */}
        {activeSection === 'subscriptions' && (
          <SubscriptionsView
            subscriptions={visibleSubscriptions}
            fxRates={fxRates}
            currencySymbol={activeCurrencySymbol}
            defaultReminderDays={activeDefaultReminderDays}
            effectiveWorkspaceView={effectiveWorkspaceView}
            hasFamily={hasFamily}
            isGuestMode={isGuestMode}
            onAddSubscription={(defaultStartDate) => {
              setEditingSubscription(null);
              setEditingSubOccurrence(null);
              setSubModalDefaultStartDate(defaultStartDate);
              setSubModalOpen(true);
            }}
            onEditSubscription={(subscription, occurrence) => {
              setEditingSubscription(subscription);
              setEditingSubOccurrence(occurrence ?? null);
              setSubModalDefaultStartDate(undefined);
              setSubModalOpen(true);
            }}
            onStatusChange={handleSubscriptionStatusChange}
            onSkipOccurrence={handleSkipOccurrence}
            onRestoreOverride={handleRestoreOverride}
            onSnoozeOccurrence={(occurrence) => setSnoozeTarget(occurrence)}
            onDeleteSubscription={(subscription) =>
              setDeleteTarget({ kind: 'subscription', subscription })
            }
            onOpenReminderSettings={() => setReminderSettingsOpen(true)}
          />
        )}

        {/* SECTION 3: FAMILY WORKSPACE */}
        {activeSection === 'family' &&
          (isApprovedUser && userProfile ? (
            <FamilyWorkspaceSection
              profile={userProfile}
              family={familyWorkspace}
              familyAccounts={familyVisibleAccounts}
              currencySymbol={activeCurrencySymbol}
              pendingInviteCode={pendingInviteCode}
              onCreateFamily={handleCreateFamily}
              onJoinFamily={handleJoinFamily}
              onLeaveFamily={handleLeaveFamily}
              onOpenNewFamilyAccount={() => {
                setEditingAccount(null);
                setAccountModalDefaultScope('family');
                setAccountModalOpen(true);
              }}
            />
          ) : (
            <GuestFamilyPromptSection
              pendingInviteCode={pendingInviteCode}
              guestSummary={guestSummary}
              onOpenAuth={(mode) => openAuthModal(mode)}
            />
          ))}

        {/* SECTION 4: USER PANEL */}
        {activeSection === 'profile' &&
          (isApprovedUser && userProfile ? (
            <UserPanelSection
              profile={userProfile}
              family={familyWorkspace}
              isSoleAdminWithOtherUsers={isSoleAdminWithOtherUsers}
              onUpdateDisplayName={handleUpdateDisplayName}
              onUpdateEmail={handleUpdateEmail}
              onUpdatePassword={handleUpdatePassword}
              onUpdateCurrencySymbol={handleUpdateCurrencySymbol}
              onDeleteAccount={handleDeleteUserAccount}
            />
          ) : (
            <GuestUserPanelSection
              guestSummary={guestSummary}
              currencySymbol={activeCurrencySymbol}
              onUpdateCurrencySymbol={handleUpdateCurrencySymbol}
              onOpenAuth={(mode) => openAuthModal(mode)}
              onRequestClearGuestData={() => setClearGuestConfirmOpen(true)}
            />
          ))}

        {/* SECTION 5: ADMIN APPROVAL PANEL */}
        {activeSection === 'admin' && userProfile?.role === 'admin' && (
          <AdminApprovalSection
            currentAdmin={userProfile}
            users={allUsers}
            onUpdateUserStatus={handleAdminUpdateUser}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-[#E5E0D8] bg-white px-6 py-4 mt-12">
        <div className="max-w-[1360px] mx-auto flex flex-col sm:flex-row items-center justify-between text-xs text-[#57534E] gap-2">
          <span>FinTrack · Personal &amp; Family Wealth Ledger</span>
          {isGuestMode ? (
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-[#0F5338]" />
              <span>
                Mode: <strong className="text-[#18181B]">Guest (Local Storage)</strong>
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F5338]" />
              <span>
                Role: <strong className="capitalize text-[#18181B]">{userProfile.role}</strong> ·
                Status:{' '}
                <strong className="capitalize text-[#15803D]">{userProfile.status}</strong>
              </span>
            </span>
          )}
        </div>
      </footer>

      {/* MODALS */}
      <CurrencyModal
        isOpen={currencyModalOpen}
        currencySymbol={activeCurrencySymbol}
        onClose={() => setCurrencyModalOpen(false)}
        onSave={handleUpdateCurrencySymbol}
      />

      <AccountModal
        isOpen={accountModalOpen}
        onClose={() => {
          setAccountModalOpen(false);
          setEditingAccount(null);
        }}
        onSave={handleSaveAccount}
        editingAccount={editingAccount}
        defaultScope={accountModalDefaultScope}
        hasFamily={hasFamily}
        currencySymbol={activeCurrencySymbol}
      />

      <EntryModal
        isOpen={entryModalOpen}
        onClose={() => {
          setEntryModalOpen(false);
          setEditingEntry(null);
        }}
        accounts={mutableAccounts}
        defaultAccountId={entryModalDefaultAccount}
        defaultMode={entryModalMode}
        editingEntry={editingEntry}
        currencySymbol={activeCurrencySymbol}
        onSave={handleSaveEntry}
      />

      <TransferModal
        isOpen={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        accounts={mutableAccounts}
        defaultFromAccountId={transferDefaultFromId}
        currencySymbol={activeCurrencySymbol}
        onTransfer={handleTransfer}
      />

      <SubscriptionFormModal
        isOpen={subModalOpen}
        onClose={() => {
          setSubModalOpen(false);
          setSubModalDefaultStartDate(undefined);
          setEditingSubscription(null);
          setEditingSubOccurrence(null);
        }}
        editingSubscription={editingSubscription}
        editingOccurrence={editingSubOccurrence}
        defaultStartDate={subModalDefaultStartDate}
        defaultScope={effectiveWorkspaceView === 'family' && hasFamily ? 'family' : 'personal'}
        hasFamily={hasFamily}
        isGuestMode={isGuestMode}
        primaryCurrencyCode={activePrimaryCurrencyCode}
        defaultReminderDays={activeDefaultReminderDays}
        onCreate={handleCreateSubscription}
        onUpdateDirect={handleUpdateSubscriptionDirect}
        onRequestEditScope={(subscription, occurrenceDate, occurrenceEffectiveDate, draft) => {
          setSubModalOpen(false);
          setEditingSubscription(null);
          setEditingSubOccurrence(null);
          setEditScopePending({ subscription, occurrenceDate, occurrenceEffectiveDate, draft });
        }}
      />

      <EditScopeModal
        isOpen={Boolean(editScopePending)}
        subscription={editScopePending?.subscription ?? null}
        occurrenceDate={editScopePending?.occurrenceDate ?? ''}
        workspaceScopeChanged={Boolean(
          editScopePending?.draft.scope &&
            editScopePending.draft.scope !== editScopePending.subscription.scope
        )}
        onClose={() => setEditScopePending(null)}
        onConfirm={handleConfirmEditScope}
      />

      <SnoozeOccurrenceModal
        isOpen={Boolean(snoozeTarget)}
        occurrence={snoozeTarget}
        onClose={() => setSnoozeTarget(null)}
        onConfirm={handleConfirmSnooze}
      />

      <ReminderSettingsModal
        isOpen={reminderSettingsOpen}
        defaultReminderDays={activeDefaultReminderDays}
        onClose={() => setReminderSettingsOpen(false)}
        onSaveDefaultReminderDays={handleUpdateDefaultReminderDays}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === 'account'
            ? `Delete Account "${deleteTarget.account.name}"?`
            : deleteTarget?.kind === 'subscription'
            ? `Delete Subscription "${deleteTarget.subscription.name}"?`
            : 'Delete Ledger Entry?'
        }
        description={
          deleteTarget?.kind === 'account'
            ? `This will permanently delete "${deleteTarget.account.name}" (${formatCurrency(
                deleteTarget.account.balance,
                activeCurrencySymbol
              )}) and all ledger entries recorded under this account.`
            : deleteTarget?.kind === 'subscription'
            ? `This will permanently delete "${deleteTarget.subscription.name}" and all scheduled occurrences and overrides.`
            : deleteTarget?.kind === 'entry'
            ? deleteTarget.entry.isTransfer
              ? `This is a linked transfer entry of ${formatCurrency(
                  deleteTarget.entry.amount,
                  activeCurrencySymbol
                )}. Deleting it will remove both transfer entries and restore the balances on both accounts.`
              : `Deleting this ${deleteTarget.entry.type} entry of ${formatCurrency(
                  deleteTarget.entry.amount,
                  activeCurrencySymbol
                )} will automatically reverse its effect on "${deleteTarget.entry.accountName}".`
            : ''
        }
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          if (deleteTarget.kind === 'account') {
            await handleDeleteAccount(deleteTarget.account);
          } else if (deleteTarget.kind === 'subscription') {
            await handleDeleteSubscription(deleteTarget.subscription);
          } else {
            await handleDeleteEntry(deleteTarget.entry);
          }
        }}
      />

      <ConfirmDeleteModal
        isOpen={clearGuestConfirmOpen}
        title="Clear All Local Guest Data?"
        description={`This will permanently remove all ${guestSummary.accountCount} local account${
          guestSummary.accountCount === 1 ? '' : 's'
        } and ${guestSummary.entryCount} ledger entr${
          guestSummary.entryCount === 1 ? 'y' : 'ies'
        } (${formatCurrency(
          guestSummary.totalBalance,
          activeCurrencySymbol
        )}) stored in this browser. This action cannot be undone.`}
        confirmLabel="Clear Local Data"
        onClose={() => setClearGuestConfirmOpen(false)}
        onConfirm={handleClearGuestData}
      />

      {isGuestMode && (
        <AuthModal
          isOpen={authModalOpen}
          initialMode={authModalMode}
          pendingInviteCode={pendingInviteCode || undefined}
          guestSummary={guestSummary}
          currencySymbol={activeCurrencySymbol}
          initialError={authModalInitialError}
          onClose={() => {
            setAuthModalOpen(false);
            setAuthModalInitialError(undefined);
          }}
          onAuthSuccess={handleAuthSuccess}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainFinanceTracker />
    </ErrorBoundary>
  );
}
