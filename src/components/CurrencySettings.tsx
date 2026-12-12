import React, { useEffect, useRef, useState } from 'react';
import { Coins, X } from 'lucide-react';
import { CURRENCY_PRESETS, VALIDATION_LIMITS } from '../types/finance';
import {
  formatCurrency,
  isValidCurrencySymbol,
  normalizeCurrencySymbol,
} from '../utils/formatters';

interface CurrencyFormBodyProps {
  inputId: string;
  draftSymbol: string;
  savedSymbol: string;
  submitting: boolean;
  error: string | null;
  onDraftChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel?: () => void;
  submitLabel?: string;
}

const CurrencyFormBody: React.FC<CurrencyFormBodyProps> = ({
  inputId,
  draftSymbol,
  savedSymbol,
  submitting,
  error,
  onDraftChange,
  onSubmit,
  onCancel,
  submitLabel = 'Save Currency',
}) => {
  const trimmed = draftSymbol.trim();
  const isValid = isValidCurrencySymbol(trimmed);
  const isUnchanged = trimmed === savedSymbol;
  const previewSymbol = isValid ? trimmed : normalizeCurrencySymbol(savedSymbol);

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {error && (
        <div
          role="alert"
          className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs"
        >
          {error}
        </div>
      )}

      {/* Curated Currency Presets */}
      <div>
        <div className="text-xs font-medium text-[#18181B] mb-2">Common Currencies</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
          {CURRENCY_PRESETS.map((preset) => {
            const isSelected = trimmed === preset.symbol;
            return (
              <button
                key={preset.code}
                type="button"
                disabled={submitting}
                title={`${preset.label} (${preset.symbol})`}
                aria-pressed={isSelected}
                onClick={() => onDraftChange(preset.symbol)}
                className={`px-2 py-2 border text-center transition-colors cursor-pointer disabled:opacity-50 ${
                  isSelected
                    ? 'bg-[#0F5338] text-white border-[#0F5338]'
                    : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8] hover:bg-[#F3F0EA]'
                }`}
              >
                <div className="font-mono text-sm font-semibold leading-tight">
                  {preset.symbol}
                </div>
                <div
                  className={`text-[10px] font-mono mt-0.5 ${
                    isSelected ? 'text-white/80' : 'text-[#57534E]'
                  }`}
                >
                  {preset.code}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Symbol Input & Live Format Preview */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        <div className="md:col-span-5">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor={inputId} className="block text-xs font-medium text-[#18181B]">
              Custom Symbol (1–5 chars)
            </label>
            <span className="text-xs font-mono tabular-nums text-[#57534E]">
              {Array.from(trimmed).length}/{VALIDATION_LIMITS.CURRENCY_SYMBOL_MAX_LENGTH}
            </span>
          </div>
          <input
            id={inputId}
            type="text"
            maxLength={VALIDATION_LIMITS.CURRENCY_SYMBOL_MAX_LENGTH}
            disabled={submitting}
            value={draftSymbol}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder="e.g. ₪, ฿, CZK"
            className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338] disabled:opacity-50"
          />
          {draftSymbol.length > 0 && !isValid && (
            <p role="alert" className="text-xs text-[#B91C1C] mt-1.5">
              Use 1–5 non-numeric characters without spaces or quotes (e.g. €, $, £, CHF).
            </p>
          )}
        </div>

        <div className="md:col-span-7">
          <div className="text-xs font-medium text-[#18181B] mb-1.5">Live Format Preview</div>
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 font-mono text-xs sm:text-sm tabular-nums">
            <span className="font-semibold text-[#18181B]">
              {formatCurrency(1234.56, previewSymbol)}
            </span>
            <span className="font-semibold text-[#15803D]">
              {formatCurrency(50, previewSymbol, true)}
            </span>
            <span className="font-semibold text-[#B91C1C]">
              {formatCurrency(-25, previewSymbol, true)}
            </span>
          </div>
        </div>
      </div>

      {/* Action Row */}
      <div
        className={`flex items-center gap-3 pt-4 border-t border-[#E5E0D8] ${
          onCancel ? 'justify-end' : 'justify-between'
        }`}
      >
        {onCancel ? (
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
        ) : (
          <span className="text-xs text-[#57534E]">
            Active symbol:{' '}
            <strong className="font-mono text-[#18181B]">{savedSymbol}</strong>
          </span>
        )}
        <button
          type="submit"
          disabled={submitting || !isValid || isUnchanged}
          className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
        >
          {submitting ? 'Saving...' : submitLabel}
        </button>
      </div>
    </form>
  );
};

export interface CurrencySettingsCardProps {
  currencySymbol: string;
  onUpdateCurrencySymbol: (symbol: string) => Promise<void>;
  isGuest?: boolean;
}

export const CurrencySettingsCard: React.FC<CurrencySettingsCardProps> = ({
  currencySymbol,
  onUpdateCurrencySymbol,
  isGuest = false,
}) => {
  const safeSaved = normalizeCurrencySymbol(currencySymbol);
  const [draftSymbol, setDraftSymbol] = useState(safeSaved);
  const lastSyncedSymbolRef = useRef(safeSaved);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync incoming external changes only if the user has not typed an unsaved draft
  useEffect(() => {
    const previousSynced = lastSyncedSymbolRef.current;
    if (safeSaved !== previousSynced) {
      lastSyncedSymbolRef.current = safeSaved;
      setDraftSymbol((current) =>
        current === previousSynced ? safeSaved : current
      );
    }
  }, [safeSaved]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = draftSymbol.trim();
    if (!isValidCurrencySymbol(trimmed)) {
      setError('Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF).');
      return;
    }
    if (trimmed === safeSaved) return;

    setSubmitting(true);
    try {
      await onUpdateCurrencySymbol(trimmed);
      setDraftSymbol(trimmed);
      lastSyncedSymbolRef.current = trimmed;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update display currency.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E5E0D8] mb-5">
        <div className="flex items-center gap-2">
          <Coins className="w-4 h-4 text-[#0F5338]" />
          <h3 className="font-display text-lg font-semibold text-[#18181B]">Display Currency</h3>
        </div>
        <span className="px-2.5 py-1 bg-[#FAF8F5] border border-[#E5E0D8] text-xs text-[#57534E]">
          Active: <strong className="font-mono text-[#18181B]">{safeSaved}</strong>
        </span>
      </div>

      <p className="text-xs text-[#57534E] mb-5 leading-relaxed max-w-2xl">
        Choose the currency symbol shown before amounts across FinTrack. Display only — existing
        balances are not converted.
        {isGuest ? ' Saved locally in this browser.' : ''}
      </p>

      <CurrencyFormBody
        inputId="currency-symbol-input"
        draftSymbol={draftSymbol}
        savedSymbol={safeSaved}
        submitting={submitting}
        error={error}
        onDraftChange={(val) => {
          setDraftSymbol(val);
          setError(null);
        }}
        onSubmit={handleSubmit}
      />
    </section>
  );
};

export interface CurrencyModalProps {
  isOpen: boolean;
  currencySymbol: string;
  onClose: () => void;
  onSave: (symbol: string) => Promise<void>;
}

export const CurrencyModal: React.FC<CurrencyModalProps> = ({
  isOpen,
  currencySymbol,
  onClose,
  onSave,
}) => {
  const safeSaved = normalizeCurrencySymbol(currencySymbol);
  const [draftSymbol, setDraftSymbol] = useState(safeSaved);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpenRef = useRef(false);

  // Initialize only on closed -> open transition so background refreshes never wipe unsaved edits
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setDraftSymbol(safeSaved);
    setError(null);
  }, [isOpen, safeSaved]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = draftSymbol.trim();
    if (!isValidCurrencySymbol(trimmed)) {
      setError('Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF).');
      return;
    }
    if (trimmed === safeSaved) {
      onClose();
      return;
    }

    setSubmitting(true);
    try {
      await onSave(trimmed);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update display currency.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="currency-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-xl w-full p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E0D8] mb-5">
          <div>
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-[#0F5338]" />
              <h3
                id="currency-modal-title"
                className="font-display text-lg font-semibold text-[#18181B]"
              >
                Display Currency
              </h3>
            </div>
            <p className="text-xs text-[#57534E] mt-1">
              Choose the currency symbol shown before amounts across FinTrack. Display only —
              existing balances are not converted.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            disabled={submitting}
            onClick={onClose}
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <CurrencyFormBody
          inputId="currency-modal-symbol-input"
          draftSymbol={draftSymbol}
          savedSymbol={safeSaved}
          submitting={submitting}
          error={error}
          onDraftChange={(val) => {
            setDraftSymbol(val);
            setError(null);
          }}
          onSubmit={handleSubmit}
          onCancel={onClose}
        />
      </div>
    </div>
  );
};
