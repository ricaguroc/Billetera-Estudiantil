type Props = {
  isPending: boolean;
  isConfirming: boolean;
  isConfirmed: boolean;
  errorMessage: string | undefined;
  successMessage: string;
};

/** Feedback line shared by every write form: signing, confirming, done or failed. */
export function ActionStatus({
  isPending,
  isConfirming,
  isConfirmed,
  errorMessage,
  successMessage,
}: Props) {
  if (isPending) return <p className="text-xs opacity-70">Esperando la firma en la billetera…</p>;
  if (isConfirming) return <p className="text-xs opacity-70">Confirmando en la red…</p>;
  if (errorMessage) return <p className="text-sm break-words text-red-500">{errorMessage}</p>;
  if (isConfirmed) return <p className="text-sm text-green-600">{successMessage}</p>;
  return null;
}

/** Label for a submit button that reflects the write state. */
export function submitLabel(
  state: { isPending: boolean; isConfirming: boolean },
  idle: string,
): string {
  if (state.isPending) return "Firmando…";
  if (state.isConfirming) return "Confirmando…";
  return idle;
}
