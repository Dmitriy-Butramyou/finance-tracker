import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  ArrowRight,
  Clock,
  ExternalLink,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID, googleProvider } from '../firebase';
import { UserProfile, VALIDATION_LIMITS } from '../types/finance';

interface AuthScreenProps {
  pendingInviteCode: string | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ pendingInviteCode }) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsEmailProviderSetup, setNeedsEmailProviderSetup] = useState(false);

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setNeedsEmailProviderSetup(false);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Sign-in popup was closed before completing authentication.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Google authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNeedsEmailProviderSetup(false);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

    if (!trimmedEmail || trimmedEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'signup' && (!trimmedName || trimmedName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH)) {
      setErrorMsg('Please provide your full name (1–100 characters).');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'signup') {
        if (trimmedName) {
          sessionStorage.setItem('patrimoine_pending_display_name', trimmedName);
        }
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        if (trimmedName) {
          await updateProfile(cred.user, { displayName: trimmedName });
        }
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err: unknown) {
      sessionStorage.removeItem('patrimoine_pending_display_name');
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
        setNeedsEmailProviderSetup(true);
        setErrorMsg(
          'Email/Password sign-in is not yet enabled in your Firebase Console. Enable it below or sign in with Google.'
        );
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setErrorMsg('Invalid email or password. Please check your credentials or create an account.');
      } else if (code === 'auth/email-already-in-use') {
        setErrorMsg('An account with this email already exists. Switch to Sign In.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col justify-between">
      {/* Top Minimal Header */}
      <header className="w-full border-b border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between">
        <span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">
          Patrimoine EUR
        </span>
        <span className="text-xs text-[#57534E] font-mono">
          EUR (€) Private &amp; Family Ledger
        </span>
      </header>

      {/* Main Split Container */}
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white border border-[#E5E0D8] items-stretch">
          {/* Left Editorial Briefing Column */}
          <div className="lg:col-span-6 p-8 lg:p-12 bg-[#F3F0EA] border-b lg:border-b-0 lg:border-r border-[#E5E0D8] flex flex-col justify-between">
            <div>
              <div className="text-xs text-[#57534E] mb-4">
                European Wealth &amp; Household Ledger · EUR (€)
              </div>
              <h1 className="font-display text-3xl lg:text-4xl font-semibold text-[#18181B] leading-tight mb-6">
                Disciplined clarity for your personal and family capital.
              </h1>
              <p className="text-sm text-[#57534E] leading-relaxed mb-8">
                Manage personal bank accounts and shared family cash reserves in a unified Euro
                ledger. Every internal transfer is reconciled atomically so monthly net growth
                reflects only genuine income and expenditure.
              </p>

              {pendingInviteCode && (
                <div className="bg-white border border-[#E5E0D8] p-4 mb-8">
                  <div className="text-xs text-[#57534E] mb-1">Family Invitation Detected</div>
                  <div className="text-sm font-medium text-[#18181B]">
                    Sign in or register to join Family Workspace{' '}
                    <span className="font-mono font-semibold text-[#0F5338]">
                      {pendingInviteCode}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-5 pt-4 border-t border-[#E5E0D8]">
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    01. Strict Workspace Isolation
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    Personal accounts stay strictly private to you, while Family accounts allow
                    equal collaboration among invited members.
                  </div>
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    02. Administrator Approval Gate
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    New accounts begin in a pending verification state. Cloud Firestore Security
                    Rules block all financial reads and writes until approved by the Administrator.
                  </div>
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    03. Transfer-Aware Net Growth
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    Cross-transfers between Personal and Family accounts update balances accurately
                    without distorting monthly profit and loss charts.
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-8 mt-8 border-t border-[#E5E0D8] flex items-center justify-between text-xs text-[#57534E]">
              <span>Currency Standard: EUR (€)</span>
              <span>Zero-Trust Firestore Rules</span>
            </div>
          </div>

          {/* Right Authentication Column */}
          <div className="lg:col-span-6 p-8 lg:p-12 flex flex-col justify-center">
            <div className="mb-6">
              <h2 className="font-display text-2xl font-semibold text-[#18181B]">
                {mode === 'signin' ? 'Sign in to your ledger' : 'Request ledger access'}
              </h2>
              <p className="text-sm text-[#57534E] mt-1">
                {mode === 'signin'
                  ? 'Authenticate with Google or your registered email credentials.'
                  : 'Create an account. New registrations require administrator approval.'}
              </p>
            </div>

            {/* Mode Segmented Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8] mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setErrorMsg(null);
                }}
                className={`py-2 px-4 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'signin'
                    ? 'bg-white text-[#18181B] border border-[#E5E0D8]'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setErrorMsg(null);
                }}
                className={`py-2 px-4 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'signup'
                    ? 'bg-white text-[#18181B] border border-[#E5E0D8]'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Google Login CTA */}
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="w-full py-2.5 px-4 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-sm font-medium flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-50 mb-6"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="relative flex py-2 items-center mb-6">
              <div className="flex-grow border-t border-[#E5E0D8]" />
              <span className="flex-shrink mx-4 text-xs text-[#57534E]">or use email</span>
              <div className="flex-grow border-t border-[#E5E0D8]" />
            </div>

            {errorMsg && (
              <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3.5 text-xs mb-5 space-y-2">
                <div>{errorMsg}</div>
                {needsEmailProviderSetup && (
                  <div className="pt-2 border-t border-[#B91C1C]/20 text-[#18181B]">
                    <p className="mb-1.5 font-medium">
                      How to enable Email/Password in Firebase Console:
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-xs text-[#57534E] mb-2">
                      <li>Open your project&apos;s Firebase Authentication Providers page.</li>
                      <li>Click &ldquo;Email/Password&rdquo;, toggle Enable, and click Save.</li>
                    </ol>
                    <a
                      href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5338] underline"
                    >
                      <span>Open Firebase Auth Console ({FIREBASE_PROJECT_ID})</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleEmailAuth} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                    Full Name
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Clara Beaumont"
                      className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@domain.eu"
                    className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <span>
                  {loading
                    ? 'Authenticating...'
                    : mode === 'signin'
                    ? 'Sign In with Email'
                    : 'Register & Request Approval'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="w-full border-t border-[#E5E0D8] bg-white px-6 py-4 flex flex-col sm:flex-row items-center justify-between text-xs text-[#57534E] gap-2">
        <span>Patrimoine EUR · Personal &amp; Family Wealth Tracker</span>
        <span>Protected by Cloud Firestore Zero-Trust Rules</span>
      </footer>
    </div>
  );
};

interface ApprovalGateScreenProps {
  profile: UserProfile;
  onRefreshProfile: () => Promise<void>;
}

export const ApprovalGateScreen: React.FC<ApprovalGateScreenProps> = ({
  profile,
  onRefreshProfile,
}) => {
  const [checking, setChecking] = useState(false);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRefreshProfile();
    } finally {
      setChecking(false);
    }
  };

  const isRejected = profile.status === 'rejected';

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col justify-between">
      <header className="w-full border-b border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between">
        <span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">
          Patrimoine EUR
        </span>
        <button
          onClick={() => signOut(auth)}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-xl w-full bg-white border border-[#E5E0D8] p-8 lg:p-10">
          <div className="flex items-center gap-3 mb-4">
            {isRejected ? (
              <ShieldAlert className="w-6 h-6 text-[#B91C1C] shrink-0" />
            ) : (
              <Clock className="w-6 h-6 text-[#B45309] shrink-0" />
            )}
            <span className="text-xs font-mono text-[#57534E]">
              Status: {isRejected ? 'Access Declined' : 'Pending Administrator Approval'}
            </span>
          </div>

          <h1 className="font-display text-2xl lg:text-3xl font-semibold text-[#18181B] mb-3">
            {isRejected
              ? 'Your ledger access request was declined.'
              : 'Your account is awaiting administrator approval.'}
          </h1>

          <p className="text-sm text-[#57534E] leading-relaxed mb-6">
            {isRejected
              ? 'The administrator has restricted access for this profile. Please contact the ledger administrator if you believe this is an error.'
              : 'For security, new registrations start in a restricted verification state. Firestore Security Rules prohibit reading or writing any financial accounts, ledger entries, or family workspaces until the Administrator approves your profile.'}
          </p>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 mb-6 space-y-2 text-xs">
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Account Holder</span>
              <span className="font-medium text-[#18181B]">{profile.displayName}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Registered Email</span>
              <span className="font-mono text-[#18181B]">{profile.email}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Security Gate</span>
              <span className="font-mono text-[#B45309]">
                {profile.status === 'pending' ? 'PENDING_ADMIN_REVIEW' : 'ACCESS_REVOKED'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleCheck}
              disabled={checking}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking Status...' : 'Check Approval Status'}</span>
            </button>

            <button
              type="button"
              onClick={() => signOut(auth)}
              className="px-4 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="mt-6 pt-6 border-t border-[#E5E0D8] flex items-start gap-2.5 text-xs text-[#57534E]">
            <Lock className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
            <span>
              Real-time listener active: this screen will automatically unlock and load your EUR
              dashboard the moment the Administrator approves your account in the Admin panel.
            </span>
          </div>
        </div>
      </main>

      <footer className="w-full border-t border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between text-xs text-[#57534E]">
        <span>Patrimoine EUR</span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F5338]" />
          <span>Firestore Rule Gate Enforced</span>
        </span>
      </footer>
    </div>
  );
};
