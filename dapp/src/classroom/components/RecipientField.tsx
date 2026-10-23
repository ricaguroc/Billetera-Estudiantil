"use client";

import { isAddress, zeroAddress, type Address } from "viem";

import { useClassRoster } from "../lib/useClassRoster";

type Props = {
  cls: Address;
  value: string;
  onChange: (value: string) => void;
};

/** True when `value` is the class contract itself (the contract rejects it as DirectEscrowTransfer). */
export function isClassAddress(value: string, cls: Address): boolean {
  return value.trim().toLowerCase() === cls.toLowerCase();
}

export function isValidRecipient(value: string, cls?: Address): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || !isAddress(trimmed, { strict: true })) return false;
  if (trimmed.toLowerCase() === zeroAddress) return false;
  return !(cls && isClassAddress(trimmed, cls));
}

/** The address field shared by mint and transfer, with a roster quick-pick. */
export function RecipientField({ cls, value, onChange }: Props) {
  const { data: roster } = useClassRoster(cls);
  const linked = (roster ?? []).filter((entry) => entry.wallet !== zeroAddress);

  const trimmed = value.trim();
  const isClass = isClassAddress(trimmed, cls);
  const isZero = trimmed.toLowerCase() === zeroAddress;
  const valid = isValidRecipient(value, cls);
  const match = valid
    ? linked.find((entry) => entry.wallet.toLowerCase() === trimmed.toLowerCase())
    : undefined;

  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs opacity-80">
        Dirección de la billetera
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0xâ€¦"
          autoComplete="off"
          spellCheck={false}
          className="rounded border px-3 py-2 font-mono text-sm"
        />
      </label>

      {linked.length > 0 && (
        <label className="flex flex-col gap-1 text-xs opacity-80">
          O elige un alumno de la lista
          <select
            value=""
            onChange={(event) => {
              if (event.target.value) onChange(event.target.value);
            }}
            className="rounded border px-3 py-2 text-sm"
          >
            <option value="">Seleccionarâ€¦</option>
            {linked.map((entry) => (
              <option key={entry.label} value={entry.wallet}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {isZero && (
        <p className="text-xs text-red-500">No puedes usar la dirección cero como destinatario.</p>
      )}
      {isClass && (
        <p className="text-xs text-red-500">
          No puedes usar la dirección de la clase como destinatario.
        </p>
      )}
      {trimmed.length > 0 && !valid && !isClass && !isZero && (
        <p className="text-xs text-red-500">
          La dirección no es válida. Revisa que esté completa y bien escrita.
        </p>
      )}
      {match && (
        <p className="text-xs text-green-600">
          Alumno: <span className="font-medium">{match.label}</span>
        </p>
      )}
    </div>
  );
}
