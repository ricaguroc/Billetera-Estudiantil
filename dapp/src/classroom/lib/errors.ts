import { BaseError, ContractFunctionRevertedError } from "viem";

import { classFactoryAbi } from "@/contracts/classFactory";
import { classTokenAbi } from "@/contracts/classToken";

/** Every custom error name declared by the two ABIs, so a typo in the table fails tsc. */
type AbiErrorName = Extract<
  (typeof classFactoryAbi)[number] | (typeof classTokenAbi)[number],
  { type: "error" }
>["name"];

/** The custom error name of a reverted contract call, if there is one. */
export function revertErrorName(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;

  const reverted = error.walk(
    (cause) => cause instanceof ContractFunctionRevertedError,
  );

  return reverted instanceof ContractFunctionRevertedError
    ? reverted.data?.errorName
    : undefined;
}

const REVERT_MESSAGES: Partial<Record<AbiErrorName, string>> = {
  // Factory
  InvalidInviteCode: "El código de invitación no es válido o ya no está disponible.",
  ClassLimitReached: "Esta cuenta alcanzó el máximo de clases permitidas.",
  InvalidClassParams: "Revisa el nombre, el símbolo y el suministro máximo de la clase.",
  RenounceDisabled: "Esta acción no está permitida.",
  OwnableUnauthorizedAccount: "Esta cuenta no tiene permiso para hacer esto.",
  // Class: ownership, supply and roster
  NotOwner: "Solo la cuenta propietaria de la clase puede hacer esto.",
  InvalidAmount: "La cantidad no es válida.",
  MaxSupplyExceeded: "La cantidad supera la capacidad restante de la clase.",
  MaxSupplyBelowSupply: "El máximo no puede ser menor que el suministro actual.",
  InvalidWindow: "El plazo debe estar entre 30 y 180 días.",
  InvalidLabel: "El nombre del alumno debe tener entre 1 y 32 caracteres.",
  UnknownLabel: "Ese nombre no está en la lista de alumnos.",
  WalletAlreadyLinked: "Esa billetera ya está vinculada a otro alumno.",
  DirectEscrowTransfer: "No se puede enviar monedas directamente a la clase.",
  MintToOrderAddress: "No se pueden crear monedas en la dirección de un pedido.",
  ERC20InvalidReceiver: "La dirección del destinatario no es válida.",
  ERC20InsufficientBalance: "El saldo no alcanza para esta operación.",
  // Class: catalog and orders
  RewardNotFound: "El premio no existe.",
  RewardInactive: "Este premio está desactivado.",
  InvalidPrice: "El precio no es válido.",
  InvalidName: "El nombre del premio debe tener entre 1 y 64 bytes.",
  OutOfStock: "Este premio no tiene existencias.",
  NoteTooLong: "La nota supera los 140 caracteres.",
  InvalidTtl: "La vigencia del pedido debe estar entre 1 minuto y 30 días.",
  OrderNotFound: "El pedido no existe.",
  OrderNotPayable: "Este pedido ya no se puede pagar.",
  OrderHasExpired: "El pedido venció.",
  WrongAmount: "El monto enviado no coincide con el precio del pedido.",
  OrderNotSettleable: "Este pedido ya fue entregado, rechazado o reembolsado.",
  NotStale: "Todavía no se cumple el plazo para el reembolso.",
  NotExpirable: "Una de las reservas ya no se puede liberar. Actualiza e inténtalo de nuevo.",
  TooManyIds: "Se enviaron demasiadas reservas a la vez.",
};

const GENERIC_REVERT = "El contrato rechazó la operación.";
const GENERIC_FAILURE = "No se pudo completar la operación. Inténtalo de nuevo.";

/** Message for a mined transaction that reverted (see `txOutcome`). */
export const TX_REVERTED_MESSAGE = "La transacción fue revertida en la red.";

function hasName(error: BaseError, name: string): boolean {
  return Boolean(
    error.walk((cause) => cause instanceof Error && cause.name === name),
  );
}

/** User-facing Spanish message for any error raised by a wallet or contract call. */
export function describeError(error: unknown): string {
  if (error instanceof BaseError) {
    const rejected = error.walk(
      (cause) =>
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        (cause as { code: unknown }).code === 4001,
    );
    if (rejected) return "Cancelaste la solicitud en la billetera.";

    if (hasName(error, "ConnectorChainMismatchError")) {
      return "Tu billetera está en otra red. Usa «Cambiar de red» e inténtalo de nuevo.";
    }
  }

  const name = revertErrorName(error);
  if (name) return REVERT_MESSAGES[name as AbiErrorName] ?? GENERIC_REVERT;

  return GENERIC_FAILURE;
}
