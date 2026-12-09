/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeftRight,
  Building2,
  Edit3,
  Landmark,
  LogOut,
  Minus,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AccountModal,
  ConfirmDeleteModal,
  EntryModal,
  EntryModalMode,
  TransferModal,
} from './components/AccountAndEntryModals';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { ApprovalGateScreen, AuthScreen } from './components/AuthAndApprovalGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  AdminApprovalSection,
  FamilyWorkspaceSection,
} from './components/FamilyAndAdminViews';
import {
  auth,
  db,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  logFirestoreError,
  OperationType,
} from './firebase';
import {
  AccountCategory,
  ApprovalStatus,
  FamilyWorkspace,
  FinanceAccount,
  LedgerEntry,
  UserProfile,
  UserRole,
  WorkspaceScope,
  WorkspaceView,
} from './types/finance';
import {
  formatDateDisplay,
  formatEUR,
  generateInviteCode,
  generateSafeId,
  getEntrySignedDelta,
  getTodayDateString,
  roundEUR,
} from './utils/formatters';

type ActiveSection = 'overview' | 'ledger' | 'family' | 'admin';

function MainFinanceTracker() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  // Navigation & Workspace view state
  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('personal');
  const prevFamilyIdRef = useRef<string>('');

  // Firestore synced collections
  const [personalAccounts, setPersonalAccounts] = useState<FinanceAccount[]>([]);
  const [familyAccounts, setFamilyAccounts] = useState<FinanceAccount[]>([]);
  const [sharedPersonalAccounts, setSharedPersonalAccounts] = useState<FinanceAccount[]>([]);
  const [personalEntries, setPersonalEntries] = useState<LedgerEntry[]>([]);
  const [familyEntries, setFamilyEntries] = useState<LedgerEntry[]>([]);
  const [sharedPersonalEntries, setSharedPersonalEntries] = useState<LedgerEntry[]>([]);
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

  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'account'; account: FinanceAccount }
    | { kind: 'entry'; entry: LedgerEntry }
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

  const reportError = useCallback(
    (error: unknown, operationType: OperationType, path: string | null) => {
      const friendly = logFirestoreError(error, operationType, path);
      setErrorBanner(friendly);
    },
    []
  );

  // Capture ?invite=CODE from URL query string
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite')?.trim().toUpperCase() || null;
    if (code) {
      sessionStorage.setItem('patrimoine_invite_code', code);
      return code;
    }
    return sessionStorage.getItem('patrimoine_invite_code');
  });

  // 1. Auth state listener & automatic UserProfile bootstrap
  const ensureOrFetchUserProfile = useCallback(async (user: User) => {
    const userDocRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        sessionStorage.removeItem('patrimoine_pending_display_name');
        const data = snap.data() as UserProfile;
        setUserProfile(data);
        return;
      }

      const pendingDisplayName =
        sessionStorage.getItem('patrimoine_pending_display_name')?.trim() || '';
      sessionStorage.removeItem('patrimoine_pending_display_name');

      const isOwnerAdmin =
        user.emailVerified && (await isBootstrappedAdminEmail(user.email));

      const nowIso = new Date().toISOString();
      const newProfile: UserProfile = {
        uid: user.uid,
        email: (user.email || 'user@domain.eu').slice(0, 254),
        displayName: (
          user.displayName ||
          pendingDisplayName ||
          user.email?.split('@')[0] ||
          'Account Holder'
        ).slice(0, 100),
        role: isOwnerAdmin ? 'admin' : 'user',
        status: isOwnerAdmin ? 'approved' : 'pending',
        familyId: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await setDoc(userDocRef, newProfile);
      setUserProfile(newProfile);
    } catch (error) {
      reportError(error, OperationType.GET, `users/${user.uid}`);
    }
  }, [reportError]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (!user) {
        setUserProfile(null);
        setPersonalAccounts([]);
        setFamilyAccounts([]);
        setSharedPersonalAccounts([]);
        setPersonalEntries([]);
        setFamilyEntries([]);
        setSharedPersonalEntries([]);
        setFamilyWorkspace(null);
        setAllUsers([]);
        setErrorBanner(null);
        setAuthReady(true);
        return;
      }

      setProfileLoading(true);
      try {
        await ensureOrFetchUserProfile(user);
      } finally {
        setProfileLoading(false);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [ensureOrFetchUserProfile]);

  // Real-time subscription to own /users/{uid} document
  useEffect(() => {
    if (!authReady || !authUser) return;
    const userDocRef = doc(db, 'users', authUser.uid);
    const unsub = onSnapshot(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          setUserProfile(snap.data() as UserProfile);
        }
      },
      (error) => {
        reportError(error, OperationType.GET, `users/${authUser.uid}`);
      }
    );
    return () => unsub();
  }, [authReady, authUser, reportError]);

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

  // 2. Real-time subscriptions to Personal Accounts & Personal Entries (only when approved)
  useEffect(() => {
    if (!authReady || !authUser || !userProfile || userProfile.status !== 'approved') {
      setPersonalAccounts([]);
      setPersonalEntries([]);
      return;
    }

    const personalAccQuery = query(
      collection(db, 'accounts'),
      where('scope', '==', 'personal'),
      where('ownerId', '==', authUser.uid)
    );

    const unsubAcc = onSnapshot(
      personalAccQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as FinanceAccount)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setPersonalAccounts(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'accounts');
      }
    );

    const personalEntQuery = query(
      collection(db, 'entries'),
      where('scope', '==', 'personal'),
      where('ownerId', '==', authUser.uid)
    );

    const unsubEnt = onSnapshot(
      personalEntQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LedgerEntry)
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
          );
        setPersonalEntries(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'entries');
      }
    );

    return () => {
      unsubAcc();
      unsubEnt();
    };
  }, [authReady, authUser, userProfile?.status, reportError]);

  // 3. Real-time subscriptions to Family Workspace, Family Accounts, Family Entries & Family-Visible Personal Accounts/Entries
  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !userProfile ||
      userProfile.status !== 'approved' ||
      !userProfile.familyId
    ) {
      setFamilyWorkspace(null);
      setFamilyAccounts([]);
      setSharedPersonalAccounts([]);
      setFamilyEntries([]);
      setSharedPersonalEntries([]);
      return;
    }

    const activeFamilyId = userProfile.familyId;
    const familyRef = doc(db, 'families', activeFamilyId);

    const unsubFam = onSnapshot(
      familyRef,
      (snap) => {
        if (snap.exists()) {
          setFamilyWorkspace(snap.data() as FamilyWorkspace);
        } else {
          setFamilyWorkspace(null);
        }
      },
      (error) => {
        reportError(error, OperationType.GET, `families/${activeFamilyId}`);
      }
    );

    const famAccQuery = query(
      collection(db, 'accounts'),
      where('scope', '==', 'family'),
      where('familyId', '==', activeFamilyId)
    );

    const unsubFamAcc = onSnapshot(
      famAccQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as FinanceAccount)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setFamilyAccounts(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'accounts');
      }
    );

    const sharedPersonalAccQuery = query(
      collection(db, 'accounts'),
      where('scope', '==', 'personal'),
      where('visibleToFamily', '==', true),
      where('sharedFamilyId', '==', activeFamilyId)
    );

    const unsubSharedPersonalAcc = onSnapshot(
      sharedPersonalAccQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as FinanceAccount)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setSharedPersonalAccounts(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'accounts');
      }
    );

    const famEntQuery = query(
      collection(db, 'entries'),
      where('scope', '==', 'family'),
      where('familyId', '==', activeFamilyId)
    );

    const unsubFamEnt = onSnapshot(
      famEntQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LedgerEntry)
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
          );
        setFamilyEntries(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'entries');
      }
    );

    const sharedPersonalEntQuery = query(
      collection(db, 'entries'),
      where('scope', '==', 'personal'),
      where('visibleToFamily', '==', true),
      where('sharedFamilyId', '==', activeFamilyId)
    );

    const unsubSharedPersonalEnt = onSnapshot(
      sharedPersonalEntQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LedgerEntry)
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
          );
        setSharedPersonalEntries(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'entries');
      }
    );

    return () => {
      unsubFam();
      unsubFamAcc();
      unsubSharedPersonalAcc();
      unsubFamEnt();
      unsubSharedPersonalEnt();
    };
  }, [authReady, authUser, userProfile?.status, userProfile?.familyId, reportError]);

  // 4. Real-time subscription to /users for Admins
  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !userProfile ||
      userProfile.status !== 'approved' ||
      userProfile.role !== 'admin'
    ) {
      setAllUsers([]);
      return;
    }

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserProfile)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setAllUsers(list);
      },
      (error) => {
        reportError(error, OperationType.LIST, 'users');
      }
    );

    return () => unsubUsers();
  }, [authReady, authUser, userProfile?.status, userProfile?.role, reportError]);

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

  // Reset account filter if switching workspace view hides the previously selected account
  useEffect(() => {
    if (
      filterAccountId !== 'ALL' &&
      !visibleAccounts.some((a) => a.id === filterAccountId)
    ) {
      setFilterAccountId('ALL');
    }
  }, [filterAccountId, visibleAccounts]);

  const canMutateAccount = useCallback(
    (acc: FinanceAccount) =>
      acc.scope === 'family' || acc.ownerId === authUser?.uid,
    [authUser?.uid]
  );

  const canMutateEntry = useCallback(
    (entry: LedgerEntry) => {
      const ownsPrimary = entry.scope === 'family' || entry.ownerId === authUser?.uid;
      if (!ownsPrimary) return false;
      // Prevent family collaborators from mutating one leg of another member's Personal<->Family transfer
      if (
        entry.isTransfer &&
        entry.counterpartyAccountId &&
        !mutableAccountIds.has(entry.counterpartyAccountId) &&
        entry.ownerId !== authUser?.uid
      ) {
        return false;
      }
      return true;
    },
    [authUser?.uid, mutableAccountIds]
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
    const totalBalance = roundEUR(
      visibleAccounts.reduce((sum, acc) => sum + acc.balance, 0)
    );
    const bankTotal = roundEUR(
      visibleAccounts
        .filter((a) => a.category === 'bank')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const cashTotal = roundEUR(
      visibleAccounts
        .filter((a) => a.category === 'cash')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const savingsTotal = roundEUR(
      visibleAccounts
        .filter((a) => a.category === 'savings')
        .reduce((sum, acc) => sum + acc.balance, 0)
    );
    const personalTotal = roundEUR(
      personalAccounts.reduce((sum, acc) => sum + acc.balance, 0)
    );
    const familyTotal = roundEUR(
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

  const syncAccountEntriesVisibility = async (
    accountId: string,
    visibleToFamily: boolean,
    sharedFamilyId: string,
    nowIso: string
  ) => {
    const relatedEntries = personalEntries.filter((e) => e.accountId === accountId);
    const chunkSize = 450;
    for (let i = 0; i < relatedEntries.length; i += chunkSize) {
      const chunk = relatedEntries.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const ent of chunk) {
        batch.update(doc(db, 'entries', ent.id), {
          visibleToFamily,
          sharedFamilyId,
          updatedAt: nowIso,
        });
      }
      await batch.commit();
    }
  };

  const syncRenamedAccountEntries = async (
    accountId: string,
    newName: string,
    nowIso: string
  ) => {
    if (!authUser) return;
    const mutableEntries = allAccessibleEntries.filter(
      (e) => e.scope === 'family' || e.ownerId === authUser.uid
    );
    const updates: { id: string; fields: Record<string, unknown> }[] = [];
    for (const ent of mutableEntries) {
      const fields: Record<string, unknown> = {};
      if (ent.accountId === accountId && ent.accountName !== newName) {
        fields.accountName = newName;
      }
      if (ent.counterpartyAccountId === accountId && ent.counterpartyAccountName !== newName) {
        fields.counterpartyAccountName = newName;
      }
      if (Object.keys(fields).length > 0) {
        fields.updatedAt = nowIso;
        updates.push({ id: ent.id, fields });
      }
    }

    const chunkSize = 450;
    for (let i = 0; i < updates.length; i += chunkSize) {
      const chunk = updates.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.update(doc(db, 'entries', item.id), item.fields);
      }
      await batch.commit();
    }
  };

  const handleToggleAccountFamilyVisibility = async (account: FinanceAccount) => {
    if (!authUser || !userProfile) return;
    if (account.scope !== 'personal' || account.ownerId !== authUser.uid) return;
    if (!userProfile.familyId) {
      showToast('Join or create a Family workspace first to share a personal account.');
      return;
    }

    const nextVisible = !Boolean(account.visibleToFamily);
    const nextSharedFamilyId = nextVisible ? userProfile.familyId : '';
    const nowIso = new Date().toISOString();

    setTogglingAccountId(account.id);
    try {
      await updateDoc(doc(db, 'accounts', account.id), {
        visibleToFamily: nextVisible,
        sharedFamilyId: nextSharedFamilyId,
        ownerName: userProfile.displayName,
        updatedAt: nowIso,
      });
      await syncAccountEntriesVisibility(
        account.id,
        nextVisible,
        nextSharedFamilyId,
        nowIso
      );
      showToast(
        nextVisible
          ? `"${account.name}" is now visible to your Family (view-only).`
          : `"${account.name}" is now private to your Personal space.`
      );
    } catch (error) {
      reportError(error, OperationType.UPDATE, `accounts/${account.id}`);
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
    if (!authUser || !userProfile) return;
    const nowIso = new Date().toISOString();
    const effectiveVisible =
      data.scope === 'personal' && Boolean(userProfile.familyId) && data.visibleToFamily;
    const effectiveSharedFamilyId = effectiveVisible ? userProfile.familyId : '';

    if (data.id) {
      // Edit existing account metadata
      const existingAcc = mutableAccounts.find((a) => a.id === data.id);
      const accRef = doc(db, 'accounts', data.id);
      const updatePayload: Record<string, unknown> = {
        name: data.name,
        category: data.category,
        updatedAt: nowIso,
      };
      if (existingAcc?.scope === 'personal') {
        updatePayload.visibleToFamily = effectiveVisible;
        updatePayload.sharedFamilyId = effectiveSharedFamilyId;
        updatePayload.ownerName = userProfile.displayName;
      }

      try {
        await updateDoc(accRef, updatePayload);
        if (existingAcc && existingAcc.name !== data.name) {
          await syncRenamedAccountEntries(data.id, data.name, nowIso);
        }
        if (
          existingAcc?.scope === 'personal' &&
          Boolean(existingAcc.visibleToFamily) !== effectiveVisible
        ) {
          await syncAccountEntriesVisibility(
            data.id,
            effectiveVisible,
            effectiveSharedFamilyId,
            nowIso
          );
        }
        showToast(`Updated account "${data.name}".`);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `accounts/${data.id}`);
      }
      return;
    }

    // Create new account (+ optional opening balance entry)
    const accountId = generateSafeId('acc');
    const familyId = data.scope === 'family' ? userProfile.familyId : '';
    const newAccount: FinanceAccount = {
      id: accountId,
      name: data.name,
      category: data.category,
      scope: data.scope,
      ownerId: authUser.uid,
      ownerName: userProfile.displayName,
      familyId,
      balance: roundEUR(data.initialBalance),
      visibleToFamily: effectiveVisible,
      sharedFamilyId: effectiveSharedFamilyId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'accounts', accountId), newAccount);

    if (data.initialBalance !== 0) {
      const entryId = generateSafeId('ent');
      const isPositive = data.initialBalance > 0;
      const openingEntry: LedgerEntry = {
        id: entryId,
        accountId,
        accountName: data.name,
        scope: data.scope,
        ownerId: authUser.uid,
        familyId,
        type: isPositive ? 'deposit' : 'withdrawal',
        amount: roundEUR(Math.abs(data.initialBalance)),
        date: getTodayDateString(),
        note: 'Opening account balance',
        isTransfer: false,
        transferGroupId: '',
        counterpartyAccountId: '',
        counterpartyAccountName: '',
        createdByUid: authUser.uid,
        createdByName: userProfile.displayName,
        visibleToFamily: effectiveVisible,
        sharedFamilyId: effectiveSharedFamilyId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      batch.set(doc(db, 'entries', entryId), openingEntry);
    }

    try {
      await batch.commit();
      showToast(`Created EUR account "${data.name}".`);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `accounts/${accountId}`);
    }
  };

  const handleDeleteAccount = async (account: FinanceAccount) => {
    if (!authUser) return;
    // Only delete entries belonging to this account that the current user is permitted to delete
    const relatedEntries = allAccessibleEntries.filter(
      (e) =>
        e.accountId === account.id &&
        (e.scope === 'family' || e.ownerId === authUser.uid)
    );

    try {
      const chunkSize = 450;
      for (let i = 0; i < relatedEntries.length; i += chunkSize) {
        const chunk = relatedEntries.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const ent of chunk) {
          batch.delete(doc(db, 'entries', ent.id));
        }
        await batch.commit();
      }

      const finalBatch = writeBatch(db);
      finalBatch.delete(doc(db, 'accounts', account.id));
      await finalBatch.commit();

      showToast(`Deleted account "${account.name}" and its ledger entries.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `accounts/${account.id}`);
    }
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
    if (!authUser || !userProfile) return;
    const nowIso = new Date().toISOString();
    const targetAccount = mutableAccounts.find((a) => a.id === data.accountId);
    if (!targetAccount) {
      throw new Error('Target account not found or is view-only.');
    }

    if (data.entryId) {
      const existingEntry = allAccessibleEntries.find((e) => e.id === data.entryId);
      if (!existingEntry) throw new Error('Original entry not found.');
      if (!canMutateEntry(existingEntry)) {
        throw new Error('You do not have permission to edit this cross-workspace entry.');
      }

      const candidateSibling =
        existingEntry.isTransfer && existingEntry.transferGroupId
          ? allAccessibleEntries.find(
              (e) =>
                e.transferGroupId === existingEntry.transferGroupId &&
                e.id !== existingEntry.id &&
                (e.scope === 'family' || e.ownerId === authUser.uid)
            )
          : undefined;

      try {
        await runTransaction(db, async (tx) => {
          const entryRef = doc(db, 'entries', existingEntry.id);
          const accountRef = doc(db, 'accounts', existingEntry.accountId);
          const [entrySnap, accountSnap] = await Promise.all([
            tx.get(entryRef),
            tx.get(accountRef),
          ]);

          if (!entrySnap.exists()) {
            throw new Error('This ledger entry no longer exists.');
          }
          if (!accountSnap.exists()) {
            throw new Error('The associated account no longer exists.');
          }

          const liveEntry = entrySnap.data() as LedgerEntry;
          const liveAccount = accountSnap.data() as FinanceAccount;

          if (liveEntry.isTransfer && liveEntry.transferGroupId) {
            let liveSibling: LedgerEntry | null = null;
            let liveSiblingAcc: FinanceAccount | null = null;
            const siblingRef = candidateSibling
              ? doc(db, 'entries', candidateSibling.id)
              : null;
            const siblingAccRef = candidateSibling
              ? doc(db, 'accounts', candidateSibling.accountId)
              : null;

            if (siblingRef && siblingAccRef) {
              const [sibSnap, sibAccSnap] = await Promise.all([
                tx.get(siblingRef),
                tx.get(siblingAccRef),
              ]);
              if (sibSnap.exists() && sibAccSnap.exists()) {
                const sData = sibSnap.data() as LedgerEntry;
                const saData = sibAccSnap.data() as FinanceAccount;
                if (
                  (sData.scope === 'family' || sData.ownerId === authUser.uid) &&
                  (saData.scope === 'family' || saData.ownerId === authUser.uid)
                ) {
                  liveSibling = sData;
                  liveSiblingAcc = saData;
                }
              }
            }

            const oldSigned = getEntrySignedDelta(liveEntry);
            const newSigned = getEntrySignedDelta({
              type: liveEntry.type,
              amount: data.amount,
            });
            const diff = roundEUR(newSigned - oldSigned);

            tx.update(entryRef, {
              amount: roundEUR(data.amount),
              date: data.date,
              note: data.note,
              updatedAt: nowIso,
            });
            tx.update(accountRef, {
              balance: roundEUR(liveAccount.balance + diff),
              updatedAt: nowIso,
            });

            if (liveSibling && liveSiblingAcc && siblingRef && siblingAccRef) {
              const sibOldSigned = getEntrySignedDelta(liveSibling);
              const sibNewSigned = getEntrySignedDelta({
                type: liveSibling.type,
                amount: data.amount,
              });
              const sibDiff = roundEUR(sibNewSigned - sibOldSigned);
              tx.update(siblingRef, {
                amount: roundEUR(data.amount),
                date: data.date,
                note: data.note,
                updatedAt: nowIso,
              });
              tx.update(siblingAccRef, {
                balance: roundEUR(liveSiblingAcc.balance + sibDiff),
                updatedAt: nowIso,
              });
            }
          } else {
            const oldSigned = getEntrySignedDelta(liveEntry);
            const newSigned = getEntrySignedDelta({
              type: data.type,
              amount: data.amount,
            });
            const balanceDelta = roundEUR(newSigned - oldSigned);

            tx.update(entryRef, {
              type: data.type,
              amount: roundEUR(data.amount),
              date: data.date,
              note: data.note,
              updatedAt: nowIso,
            });
            tx.update(accountRef, {
              balance: roundEUR(liveAccount.balance + balanceDelta),
              updatedAt: nowIso,
            });
          }
        });
        showToast('Updated ledger entry and reconciled account balance.');
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `entries/${data.entryId}`);
      }
      return;
    }

    // Create a new deposit (+) or withdrawal (-) entry atomically against live server balance
    const entryId = generateSafeId('ent');
    try {
      const result = await runTransaction(db, async (tx) => {
        const accountRef = doc(db, 'accounts', data.accountId);
        const accountSnap = await tx.get(accountRef);
        if (!accountSnap.exists()) {
          throw new Error('Target account no longer exists.');
        }

        const liveAccount = accountSnap.data() as FinanceAccount;
        const inheritVisible =
          liveAccount.scope === 'personal' &&
          Boolean(liveAccount.visibleToFamily) &&
          Boolean(userProfile.familyId);
        const inheritSharedFamilyId = inheritVisible
          ? liveAccount.sharedFamilyId || userProfile.familyId
          : '';

        let resolvedType: 'deposit' | 'withdrawal' = data.type;
        let resolvedAmount = roundEUR(data.amount);
        let nextBalance: number;
        let signedDelta: number;

        if (typeof data.targetBalance === 'number') {
          const liveDelta = roundEUR(data.targetBalance - liveAccount.balance);
          if (liveDelta === 0) {
            throw new Error('Account balance already matches the entered total.');
          }
          resolvedType = liveDelta > 0 ? 'deposit' : 'withdrawal';
          resolvedAmount = roundEUR(Math.abs(liveDelta));
          nextBalance = roundEUR(data.targetBalance);
          signedDelta = liveDelta;
        } else {
          signedDelta = getEntrySignedDelta({ type: resolvedType, amount: resolvedAmount });
          nextBalance = roundEUR(liveAccount.balance + signedDelta);
        }

        const newEntry: LedgerEntry = {
          id: entryId,
          accountId: liveAccount.id,
          accountName: liveAccount.name,
          scope: liveAccount.scope,
          ownerId: authUser.uid,
          familyId: liveAccount.scope === 'family' ? liveAccount.familyId : '',
          type: resolvedType,
          amount: resolvedAmount,
          date: data.date,
          note: data.note,
          isTransfer: false,
          transferGroupId: '',
          counterpartyAccountId: '',
          counterpartyAccountName: '',
          createdByUid: authUser.uid,
          createdByName: userProfile.displayName,
          visibleToFamily: inheritVisible,
          sharedFamilyId: inheritSharedFamilyId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.set(doc(db, 'entries', entryId), newEntry);
        tx.update(accountRef, {
          balance: nextBalance,
          updatedAt: nowIso,
        });

        return {
          accountName: liveAccount.name,
          nextBalance,
          signedDelta,
          resolvedType,
          resolvedAmount,
        };
      });

      if (typeof data.targetBalance === 'number') {
        showToast(
          `Updated "${result.accountName}" to ${formatEUR(result.nextBalance)} (${formatEUR(
            result.signedDelta,
            true
          )} ${result.resolvedType === 'deposit' ? 'gain' : 'loss'}).`
        );
      } else {
        showToast(
          `Recorded ${result.resolvedType === 'deposit' ? '+' : '-'}${formatEUR(
            result.resolvedAmount
          )} on ${result.accountName}.`
        );
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `entries/${entryId}`);
    }
  };

  const handleDeleteEntry = async (entry: LedgerEntry) => {
    if (!authUser) return;
    if (!canMutateEntry(entry)) {
      throw new Error('You do not have permission to delete this cross-workspace entry.');
    }

    const nowIso = new Date().toISOString();
    const candidateSibling =
      entry.isTransfer && entry.transferGroupId
        ? allAccessibleEntries.find(
            (e) =>
              e.transferGroupId === entry.transferGroupId &&
              e.id !== entry.id &&
              (e.scope === 'family' || e.ownerId === authUser.uid)
          )
        : undefined;

    try {
      await runTransaction(db, async (tx) => {
        const entryRef = doc(db, 'entries', entry.id);
        const parentAccRef = doc(db, 'accounts', entry.accountId);
        const siblingRef = candidateSibling
          ? doc(db, 'entries', candidateSibling.id)
          : null;
        const siblingAccRef = candidateSibling
          ? doc(db, 'accounts', candidateSibling.accountId)
          : null;

        const [entrySnap, parentAccSnap, siblingSnap, siblingAccSnap] =
          await Promise.all([
            tx.get(entryRef),
            tx.get(parentAccRef),
            siblingRef ? tx.get(siblingRef) : Promise.resolve(null),
            siblingAccRef ? tx.get(siblingAccRef) : Promise.resolve(null),
          ]);

        if (!entrySnap.exists()) {
          return;
        }

        const liveEntry = entrySnap.data() as LedgerEntry;
        const reverseDelta = roundEUR(-getEntrySignedDelta(liveEntry));

        tx.delete(entryRef);
        if (parentAccSnap.exists()) {
          const liveParentAcc = parentAccSnap.data() as FinanceAccount;
          tx.update(parentAccRef, {
            balance: roundEUR(liveParentAcc.balance + reverseDelta),
            updatedAt: nowIso,
          });
        }

        if (siblingRef && siblingSnap && siblingSnap.exists()) {
          const liveSibling = siblingSnap.data() as LedgerEntry;
          if (liveSibling.scope === 'family' || liveSibling.ownerId === authUser.uid) {
            tx.delete(siblingRef);
            if (siblingAccRef && siblingAccSnap && siblingAccSnap.exists()) {
              const liveSibAcc = siblingAccSnap.data() as FinanceAccount;
              if (liveSibAcc.scope === 'family' || liveSibAcc.ownerId === authUser.uid) {
                const sibReverse = roundEUR(-getEntrySignedDelta(liveSibling));
                tx.update(siblingAccRef, {
                  balance: roundEUR(liveSibAcc.balance + sibReverse),
                  updatedAt: nowIso,
                });
              }
            }
          }
        }
      });

      showToast('Deleted entry and restored account balance.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `entries/${entry.id}`);
    }
  };

  const handleTransfer = async (data: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    note: string;
  }) => {
    if (!authUser || !userProfile) return;

    const nowIso = new Date().toISOString();
    const transferGroupId = generateSafeId('trf');
    const outEntryId = generateSafeId('ent');
    const inEntryId = generateSafeId('ent');
    const cleanAmount = roundEUR(data.amount);

    try {
      const { fromName, toName } = await runTransaction(db, async (tx) => {
        const fromAccRef = doc(db, 'accounts', data.fromAccountId);
        const toAccRef = doc(db, 'accounts', data.toAccountId);
        const [fromSnap, toSnap] = await Promise.all([
          tx.get(fromAccRef),
          tx.get(toAccRef),
        ]);

        if (!fromSnap.exists() || !toSnap.exists()) {
          throw new Error('Source or destination account not found.');
        }

        const fromAcc = fromSnap.data() as FinanceAccount;
        const toAcc = toSnap.data() as FinanceAccount;

        const fromVisible =
          fromAcc.scope === 'personal' &&
          Boolean(fromAcc.visibleToFamily) &&
          Boolean(userProfile.familyId);
        const fromSharedFamilyId = fromVisible
          ? fromAcc.sharedFamilyId || userProfile.familyId
          : '';

        const toVisible =
          toAcc.scope === 'personal' &&
          Boolean(toAcc.visibleToFamily) &&
          Boolean(userProfile.familyId);
        const toSharedFamilyId = toVisible
          ? toAcc.sharedFamilyId || userProfile.familyId
          : '';

        const outEntry: LedgerEntry = {
          id: outEntryId,
          accountId: fromAcc.id,
          accountName: fromAcc.name,
          scope: fromAcc.scope,
          ownerId: authUser.uid,
          familyId: fromAcc.scope === 'family' ? fromAcc.familyId : '',
          type: 'transfer_out',
          amount: cleanAmount,
          date: data.date,
          note: data.note || `Transfer to ${toAcc.name}`,
          isTransfer: true,
          transferGroupId,
          counterpartyAccountId: toAcc.id,
          counterpartyAccountName: toAcc.name,
          createdByUid: authUser.uid,
          createdByName: userProfile.displayName,
          visibleToFamily: fromVisible,
          sharedFamilyId: fromSharedFamilyId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const inEntry: LedgerEntry = {
          id: inEntryId,
          accountId: toAcc.id,
          accountName: toAcc.name,
          scope: toAcc.scope,
          ownerId: authUser.uid,
          familyId: toAcc.scope === 'family' ? toAcc.familyId : '',
          type: 'transfer_in',
          amount: cleanAmount,
          date: data.date,
          note: data.note || `Transfer from ${fromAcc.name}`,
          isTransfer: true,
          transferGroupId,
          counterpartyAccountId: fromAcc.id,
          counterpartyAccountName: fromAcc.name,
          createdByUid: authUser.uid,
          createdByName: userProfile.displayName,
          visibleToFamily: toVisible,
          sharedFamilyId: toSharedFamilyId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.set(doc(db, 'entries', outEntryId), outEntry);
        tx.set(doc(db, 'entries', inEntryId), inEntry);
        tx.update(fromAccRef, {
          balance: roundEUR(fromAcc.balance - cleanAmount),
          updatedAt: nowIso,
        });
        tx.update(toAccRef, {
          balance: roundEUR(toAcc.balance + cleanAmount),
          updatedAt: nowIso,
        });

        return { fromName: fromAcc.name, toName: toAcc.name };
      });

      showToast(`Transferred ${formatEUR(cleanAmount)} from ${fromName} to ${toName}.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `entries/${transferGroupId}`);
    }
  };

  // Family creation, joining, and leaving
  const handleCreateFamily = async (familyName: string) => {
    if (!authUser || !userProfile) return;
    const inviteCode = generateInviteCode();
    const nowIso = new Date().toISOString();
    const memberLabel = userProfile.displayName.slice(0, 100);

    const newFamily: FamilyWorkspace = {
      id: inviteCode,
      name: familyName,
      inviteCode,
      createdBy: authUser.uid,
      memberIds: [authUser.uid],
      memberNames: [memberLabel],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'families', inviteCode), newFamily);
    batch.update(doc(db, 'users', authUser.uid), {
      familyId: inviteCode,
      updatedAt: nowIso,
    });

    try {
      await batch.commit();
      sessionStorage.removeItem('patrimoine_invite_code');
      setPendingInviteCode(null);
      showToast(`Created Family workspace "${familyName}" (Invite Code: ${inviteCode}).`);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `families/${inviteCode}`);
    }
  };

  const handleJoinFamily = async (inviteCode: string) => {
    if (!authUser || !userProfile) return;
    const familyRef = doc(db, 'families', inviteCode);
    const userRef = doc(db, 'users', authUser.uid);
    const nowIso = new Date().toISOString();
    const memberLabel = userProfile.displayName.slice(0, 100);

    try {
      const familyName = await runTransaction(db, async (tx) => {
        const snap = await tx.get(familyRef);
        if (!snap.exists()) {
          throw new Error(`No Family workspace found with invite code "${inviteCode}".`);
        }

        const famData = snap.data() as FamilyWorkspace;
        const alreadyMember = famData.memberIds.includes(authUser.uid);

        if (!alreadyMember && famData.memberIds.length >= 20) {
          throw new Error('This Family workspace has reached the maximum of 20 members.');
        }

        if (!alreadyMember) {
          tx.update(familyRef, {
            memberIds: [...famData.memberIds, authUser.uid],
            memberNames: [...famData.memberNames, memberLabel],
            updatedAt: nowIso,
          });
        }
        tx.update(userRef, {
          familyId: inviteCode,
          updatedAt: nowIso,
        });

        return famData.name;
      });

      sessionStorage.removeItem('patrimoine_invite_code');
      setPendingInviteCode(null);
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      showToast(`Joined Family workspace "${familyName}".`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `families/${inviteCode}`);
    }
  };

  const handleLeaveFamily = async () => {
    if (!authUser || !userProfile || !familyWorkspace) return;
    const nowIso = new Date().toISOString();
    const activeFamilyId = familyWorkspace.id;
    const activeFamilyName = familyWorkspace.name;

    try {
      // 1. Revoke family visibility on any shared personal accounts & entries first
      const sharedOwnAccounts = personalAccounts.filter((a) => a.visibleToFamily);
      for (const acc of sharedOwnAccounts) {
        await updateDoc(doc(db, 'accounts', acc.id), {
          visibleToFamily: false,
          sharedFamilyId: '',
          updatedAt: nowIso,
        });
        await syncAccountEntriesVisibility(acc.id, false, '', nowIso);
      }

      // 2. Atomically remove user from /families/{familyId} and clear /users/{uid}.familyId
      await runTransaction(db, async (tx) => {
        const familyRef = doc(db, 'families', activeFamilyId);
        const userRef = doc(db, 'users', authUser.uid);
        const famSnap = await tx.get(familyRef);

        if (famSnap.exists()) {
          const famData = famSnap.data() as FamilyWorkspace;
          const memberIdx = famData.memberIds.indexOf(authUser.uid);
          if (memberIdx !== -1) {
            const nextMemberIds = famData.memberIds.filter((_, idx) => idx !== memberIdx);
            const nextMemberNames =
              famData.memberNames.length === famData.memberIds.length
                ? famData.memberNames.filter((_, idx) => idx !== memberIdx)
                : famData.memberNames.slice(0, nextMemberIds.length);

            if (nextMemberIds.length === 0) {
              tx.delete(familyRef);
            } else {
              tx.update(familyRef, {
                memberIds: nextMemberIds,
                memberNames: nextMemberNames,
                updatedAt: nowIso,
              });
            }
          }
        }

        tx.update(userRef, {
          familyId: '',
          updatedAt: nowIso,
        });
      });

      setWorkspaceView('personal');
      showToast(`Left Family workspace "${activeFamilyName}".`);
    } catch (error) {
      reportError(error, OperationType.UPDATE, `families/${activeFamilyId}`);
    }
  };

  const handleAdminUpdateUser = async (
    targetUid: string,
    status: ApprovalStatus,
    role: UserRole
  ) => {
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'users', targetUid), {
        status,
        role,
        updatedAt: nowIso,
      });
      showToast(`Updated user access (${status.toUpperCase()} · ${role.toUpperCase()}).`);
    } catch (error) {
      reportError(error, OperationType.UPDATE, `users/${targetUid}`);
    }
  };

  // =========================================================================
  // RENDER GATES (LOADING, UNAUTHENTICATED, PENDING APPROVAL)
  // =========================================================================

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex items-center justify-center p-6">
        <div className="bg-white border border-[#E5E0D8] px-8 py-6 text-center">
          <div className="font-display text-lg font-semibold mb-1">Patrimoine EUR</div>
          <div className="text-xs text-[#57534E] font-mono">
            Verifying security credentials &amp; ledger state...
          </div>
        </div>
      </div>
    );
  }

  if (!authUser || !userProfile) {
    return <AuthScreen pendingInviteCode={pendingInviteCode} />;
  }

  if (userProfile.status !== 'approved') {
    return (
      <ApprovalGateScreen
        profile={userProfile}
        onRefreshProfile={async () => {
          await ensureOrFetchUserProfile(authUser);
        }}
      />
    );
  }

  const pendingApprovalsCount = allUsers.filter((u) => u.status === 'pending').length;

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
          Patrimoine EUR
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
            onClick={() => setActiveSection('family')}
            className={`hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
              activeSection === 'family'
                ? 'text-[#18181B] border-b-2 border-[#0F5338]'
                : ''
            }`}
          >
            Family Space
          </button>
          {userProfile.role === 'admin' && (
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
                  effectiveWorkspaceView === 'family' && userProfile.familyId ? 'family' : 'personal'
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
            + Log EUR Entry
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
          onClick={() => setActiveSection('family')}
          className={`py-1 whitespace-nowrap shrink-0 ${
            activeSection === 'family' ? 'text-[#0F5338] font-semibold' : ''
          }`}
        >
          Family Space
        </button>
        {userProfile.role === 'admin' && (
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
              <div>
                Signed in as{' '}
                <span className="font-medium text-[#18181B]">{userProfile.displayName}</span>
                <span> · </span>
                <span className="font-mono">{userProfile.email}</span>
              </div>
              <div>
                <span>Personal: {formatEUR(metrics.personalTotal)}</span>
                {hasFamily && (
                  <>
                    <span> · </span>
                    <span>
                      Family: {formatEUR(metrics.familyTotal)}
                    </span>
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
                  effectiveWorkspaceView === 'family' && userProfile.familyId ? 'family' : 'personal'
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
              <span>Transfer EUR</span>
            </button>

            <button
              type="button"
              onClick={() => signOut(auth)}
              className="px-3 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </section>

        {/* Pending Invite Banner if user opened an invite link */}
        {pendingInviteCode && !userProfile.familyId && (
          <section className="bg-[#F3F0EA] border border-[#0F5338] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-[#18181B]">
              You opened a Family invitation link for code{' '}
              <span className="font-mono font-semibold text-[#0F5338]">{pendingInviteCode}</span>.
              Join now to access shared family accounts.
            </div>
            <div className="flex items-center gap-2 shrink-0">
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
              <button
                type="button"
                onClick={() => {
                  sessionStorage.removeItem('patrimoine_invite_code');
                  setPendingInviteCode(null);
                }}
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
            {/* Total EUR Balance & Asset Breakdown Strip */}
            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="text-xs text-[#57534E] mb-2">
                  {effectiveWorkspaceView === 'personal'
                    ? 'Personal Net Balance (EUR)'
                    : effectiveWorkspaceView === 'family'
                    ? 'Family Shared Balance (EUR)'
                    : 'Combined Total Balance (EUR)'}
                </div>
                <div className="font-mono text-3xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatEUR(metrics.totalBalance)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.length} Active Account{visibleAccounts.length === 1 ? '' : 's'} ·{' '}
                  {visibleEntries.length} Ledger Entr{visibleEntries.length === 1 ? 'y' : 'ies'}
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Bank Accounts (EUR)</span>
                  <Landmark className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatEUR(metrics.bankTotal)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.filter((a) => a.category === 'bank').length} Checking / Bank
                  Account(s)
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Cash Savings (EUR)</span>
                  <Wallet className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatEUR(metrics.cashTotal)}
                </div>
                <div className="text-xs text-[#57534E]">
                  {visibleAccounts.filter((a) => a.category === 'cash').length} Physical Cash
                  Account(s)
                </div>
              </div>

              <div className="bg-white border border-[#E5E0D8] p-6">
                <div className="flex items-center justify-between text-xs text-[#57534E] mb-2">
                  <span>Savings Vaults (EUR)</span>
                  <Building2 className="w-4 h-4 text-[#0F5338]" />
                </div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] mb-2">
                  {formatEUR(metrics.savingsTotal)}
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
            />

            {/* Account Breakdown & Recent Entries Grid */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Account Breakdown Card */}
              <div className="lg:col-span-5 bg-white border border-[#E5E0D8] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-4">
                    <div>
                      <div className="text-xs text-[#57534E]">
                        Account Breakdown · EUR (€)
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
                          effectiveWorkspaceView === 'family' && userProfile.familyId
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
                        {effectiveWorkspaceView === 'family' && !userProfile.familyId
                          ? 'You have not joined a Family workspace yet.'
                          : 'No EUR accounts exist in this view yet.'}
                      </p>
                      {effectiveWorkspaceView === 'family' && !userProfile.familyId ? (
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
                              effectiveWorkspaceView === 'family' && userProfile.familyId
                                ? 'family'
                                : 'personal'
                            );
                            setAccountModalOpen(true);
                          }}
                          className="px-4 py-2 bg-[#0F5338] text-white text-xs font-medium cursor-pointer"
                        >
                          Create First EUR Account
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E0D8]">
                      {visibleAccounts.map((acc) => {
                        const isMutable = canMutateAccount(acc);
                        const isOwnPersonal = acc.scope === 'personal' && acc.ownerId === authUser.uid;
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
                                      disabled={!userProfile.familyId || togglingAccountId === acc.id}
                                      onClick={() => handleToggleAccountFamilyVisibility(acc)}
                                      title={
                                        userProfile.familyId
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
                                        : !userProfile.familyId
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
                                  {formatEUR(acc.balance)}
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
                      {formatEUR(metrics.totalBalance)}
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
                        Chronological EUR Movements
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
                          Log First EUR Entry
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
                                    ? 'EUR Deposit'
                                    : 'EUR Withdrawal')}
                              </div>
                              <div className="text-xs text-[#57534E] mt-0.5">
                                <span>{entry.accountName}</span>
                                <span> · </span>
                                <span className="capitalize">
                                  {entry.scope === 'personal' && entry.ownerId !== authUser.uid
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
                                {formatEUR(signed, true)}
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
                    Personal &amp; Shared Family Accounts · EUR (€)
                  </div>
                  <h2 className="font-display text-xl font-semibold text-[#18181B]">
                    Managed EUR Accounts ({visibleAccounts.length})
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
                        effectiveWorkspaceView === 'family' && userProfile.familyId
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
                        <th className="py-3 px-4 font-medium text-right">Current Balance (EUR)</th>
                        <th className="py-3 pl-4 font-medium text-right">Quick Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D8] text-sm">
                      {visibleAccounts.map((acc) => {
                        const isMutable = canMutateAccount(acc);
                        const isOwnPersonal = acc.scope === 'personal' && acc.ownerId === authUser.uid;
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
                              {isOwnPersonal ? (
                                <div className="inline-flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={isSharedPersonal}
                                    disabled={!userProfile.familyId || togglingAccountId === acc.id}
                                    onClick={() => handleToggleAccountFamilyVisibility(acc)}
                                    title={
                                      userProfile.familyId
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
                                      : !userProfile.familyId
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
                              {formatEUR(acc.balance)}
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
                    EUR Ledger Entries ({filteredLedgerEntries.length})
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
                        <th className="py-3 px-4 font-medium text-right">Amount (EUR)</th>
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
                                {entry.scope === 'personal' && entry.ownerId !== authUser.uid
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
                              {formatEUR(signed, true)}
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

        {/* SECTION 3: FAMILY WORKSPACE */}
        {activeSection === 'family' && (
          <FamilyWorkspaceSection
            profile={userProfile}
            family={familyWorkspace}
            familyAccounts={familyVisibleAccounts}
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
        )}

        {/* SECTION 4: ADMIN APPROVAL PANEL */}
        {activeSection === 'admin' && userProfile.role === 'admin' && (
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
          <span>Patrimoine EUR · Personal &amp; Family Wealth Ledger (EUR €)</span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0F5338]" />
            <span>
              Role: <strong className="capitalize text-[#18181B]">{userProfile.role}</strong> ·
              Status: <strong className="capitalize text-[#15803D]">{userProfile.status}</strong>
            </span>
          </span>
        </div>
      </footer>

      {/* MODALS */}
      <AccountModal
        isOpen={accountModalOpen}
        onClose={() => {
          setAccountModalOpen(false);
          setEditingAccount(null);
        }}
        onSave={handleSaveAccount}
        editingAccount={editingAccount}
        defaultScope={accountModalDefaultScope}
        hasFamily={Boolean(userProfile.familyId)}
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
        onSave={handleSaveEntry}
      />

      <TransferModal
        isOpen={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        accounts={mutableAccounts}
        defaultFromAccountId={transferDefaultFromId}
        onTransfer={handleTransfer}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === 'account'
            ? `Delete Account "${deleteTarget.account.name}"?`
            : 'Delete Ledger Entry?'
        }
        description={
          deleteTarget?.kind === 'account'
            ? `This will permanently delete "${deleteTarget.account.name}" (${formatEUR(
                deleteTarget.account.balance
              )}) and all ledger entries recorded under this account.`
            : deleteTarget?.kind === 'entry'
            ? deleteTarget.entry.isTransfer
              ? `This is a linked transfer entry of ${formatEUR(
                  deleteTarget.entry.amount
                )}. Deleting it will remove both transfer entries and restore the balances on both accounts.`
              : `Deleting this ${deleteTarget.entry.type} entry of ${formatEUR(
                  deleteTarget.entry.amount
                )} will automatically reverse its effect on "${deleteTarget.entry.accountName}".`
            : ''
        }
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          if (deleteTarget.kind === 'account') {
            await handleDeleteAccount(deleteTarget.account);
          } else {
            await handleDeleteEntry(deleteTarget.entry);
          }
        }}
      />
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
