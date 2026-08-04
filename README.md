# CriptoClase (CCL)

Token educativo de recompensa por participación, con una tienda de premios en cadena.

Un docente premia la participación en clase acuñando CCL a la dirección de un alumno. Los
alumnos gastan esos tokens en un catálogo de premios que el docente publica. Cada premio y
cada canje quedan registrados en la cadena, de modo que el historial de la clase es auditable
y no puede reescribirse en silencio.

**Un CCL significa exactamente una participación en clase validada por el docente.** Esa frase
es todo el modelo de dominio, y casi cada decisión de diseño de este repositorio existe para
mantenerla verdadera.

CCL no tiene valor económico y no está pensado para comerciarse en ningún mercado. Está
diseñado para correr en una red privada, nunca en una pública.

> **Nota sobre el idioma:** este documento está en español porque es material de estudio. El
> código, los comentarios, los identificadores, la NatSpec y los textos de la interfaz están
> en inglés, y así deben permanecer.

---

## Índice

**Parte I — La teoría**
1. [Qué es un contrato inteligente](#1-qué-es-un-contrato-inteligente)
2. [Cómo se ejecuta: cuentas, transacciones y gas](#2-cómo-se-ejecuta-cuentas-transacciones-y-gas)
3. [Qué es un estándar y qué es ERC20](#3-qué-es-un-estándar-y-qué-es-erc20)
4. [Qué es la ABI](#4-qué-es-la-abi)
5. [Cómo se unen los contratos entre sí](#5-cómo-se-unen-los-contratos-entre-sí)
6. [Cómo se comunica la web app con la cadena](#6-cómo-se-comunica-la-web-app-con-la-cadena)
7. [El recorrido completo de un click](#7-el-recorrido-completo-de-un-click)

**Parte II — El proyecto**
8. [Las cuatro capas](#8-las-cuatro-capas)
9. [Decisiones de diseño y su porqué](#9-decisiones-de-diseño-y-su-porqué)
10. [Modelo de seguridad](#10-modelo-de-seguridad)
11. [Puesta en marcha](#11-puesta-en-marcha)
12. [Estructura del proyecto y scripts](#12-estructura-del-proyecto-y-scripts)
13. [Lo que todavía no está construido](#13-lo-que-todavía-no-está-construido)

---
---

# Parte I — La teoría

## 1. Qué es un contrato inteligente

Un contrato inteligente es **un programa cuyo estado vive en la cadena de bloques**.

No en un servidor que vos controlás. No en una base de datos a la que podés entrar por SSH.
El código, una vez desplegado, es inmutable, y su almacenamiento es público y está replicado
en cada nodo de la red.

Esto tiene tres consecuencias que hay que entender antes de escribir una sola línea:

**No existe un `UPDATE` fuera de banda.** Si el contrato dice que solo el docente puede acuñar
tokens, no hay panel de administración detrás de escena que permita saltarse esa regla. La
regla *es* el programa.

**No existe la privacidad.** Cada variable de estado, incluso las marcadas `private`, es
legible por cualquiera que lea el almacenamiento del contrato. `private` en Solidity significa
"otros contratos no pueden leerla desde el código", no "es secreta".

**No existe el azar ni el mundo exterior.** El contrato debe ser determinista: dada la misma
entrada y el mismo estado, cada nodo del mundo tiene que llegar exactamente al mismo
resultado, o la red no puede ponerse de acuerdo. Por eso un contrato no puede llamar a una API,
ni leer la hora real, ni generar un número aleatorio genuino.

Esa última restricción explica una decisión central de CriptoClase: **el contrato no puede
saber si el premio físico fue entregado en el aula.** Por eso `fulfillRedemption` existe — es
la atestación del docente de que ocurrió algo que la cadena no puede observar por sí misma.

### La EVM

El código Solidity no corre tal cual. Se compila a **bytecode** que ejecuta la EVM (Ethereum
Virtual Machine): una máquina de pila con palabras de 256 bits. Cada nodo de la red corre esa
misma máquina virtual sobre las mismas instrucciones, y por eso todos llegan al mismo estado.

Que la palabra sea de 256 bits no es un detalle académico. Es la razón de que `uint256` sea el
tipo natural en Solidity, y la razón de que en JavaScript todo entero que venga de la cadena
llegue como `bigint` y no como `number` (volvemos a esto en la sección 6).

---

## 2. Cómo se ejecuta: cuentas, transacciones y gas

### Dos tipos de cuenta

| Tipo | Controlada por | Puede iniciar una transacción | Tiene código |
| --- | --- | --- | --- |
| **EOA** (Externally Owned Account) | Una clave privada | Sí | No |
| **Cuenta de contrato** | Su propio código | No | Sí |

Tu MetaMask administra EOAs. Una EOA es literalmente un par de claves: la dirección es
derivada de la clave pública, y firmar con la clave privada es lo único que prueba que sos
vos. **Nada más que la firma prueba identidad en la cadena.**

Un contrato nunca actúa solo. Siempre hay una EOA al principio de la cadena de llamadas que
firmó y pagó. Esto es importante para entender por qué "iniciar sesión" no existe en la cadena
— tema que aparece en la sección 13.

### Lectura contra escritura

Es la distinción operativa más importante de todo el desarrollo dApp.

| | **Lectura** (`eth_call`) | **Escritura** (transacción) |
| --- | --- | --- |
| Necesita billetera | No | Sí — debe firmarse |
| Cuesta gas | No | Sí |
| Cambia el estado | No | Sí |
| Cuándo devuelve resultado | Inmediato | Cuando se mina |
| Quién la ve | Solo vos | Toda la red |

Una lectura se ejecuta localmente en un nodo, contra el estado actual, y se descarta. Nadie se
entera. Por eso el encabezado de CriptoClase muestra `cap` y `symbol` **antes** de que
conectes cualquier billetera: son lecturas que van directo al nodo por HTTP.

Una escritura es una transacción firmada que se propaga a la red, entra en un bloque y modifica
el estado de forma permanente.

### Gas

El gas es lo que **garantiza que una transacción termine**.

Toda instrucción de la EVM cuesta una cantidad fija de gas. Quien envía la transacción declara
un límite. Si la ejecución lo supera, revierte y el gas consumido se pierde igual. De ahí que
un bucle infinito no congele la red: se queda sin gas y muere.

Esto se deduce del problema de la parada — no se puede analizar un programa arbitrario y
decidir si termina. El gas resuelve el problema por la fuerza bruta: cobra por cada paso, así
que ningún programa puede correr para siempre.

**El medidor de gas no se puede quitar. Su precio sí.** Lo configurable es el *precio* del gas,
y una red privada normalmente lo pone en cero para que los alumnos no necesiten tener moneda
nativa para canjear un premio. La cuenta sigue existiendo; el costo es cero.

### Revertir es atómico

Cuando un contrato revierte, **todos** los cambios de estado de esa transacción se deshacen,
no solo el último. No hay estados a medio aplicar. Esto es lo que hace seguro escribir
`redeem`: descuenta stock, guarda el registro y quema tokens en secuencia, y si algo falla al
final, nada de lo anterior queda hecho.

---

## 3. Qué es un estándar y qué es ERC20

### El problema que resuelve un estándar

Supongamos que cada quien escribe su propio token con los nombres de función que se le
ocurren. Uno lo llama `enviar`, otro `send`, otro `moveTokens`. El resultado: ninguna
billetera, ningún exchange y ninguna aplicación puede mostrar tu token sin escribir código
específico para él.

Un estándar es **un acuerdo sobre la forma de la interfaz**, no sobre la implementación. Si tu
contrato expone estas funciones con estos nombres, estos parámetros y estos tipos de retorno,
cualquier herramienta del ecosistema sabe hablar con él sin conocerlo previamente.

- **EIP** (Ethereum Improvement Proposal) — una propuesta de mejora del ecosistema.
- **ERC** (Ethereum Request for Comments) — la subcategoría de EIP que define estándares de
  aplicación. ERC20 es el EIP-20.

### La interfaz ERC20

**Obligatorias:**

| Función | Qué hace |
| --- | --- |
| `totalSupply() → uint256` | Cuántos tokens existen en total |
| `balanceOf(address) → uint256` | Saldo de una dirección |
| `transfer(address to, uint256 v) → bool` | Mueve tokens de quien llama a `to` |
| `approve(address spender, uint256 v) → bool` | Autoriza a `spender` a gastar en tu nombre |
| `allowance(address owner, address spender) → uint256` | Cuánto le queda autorizado |
| `transferFrom(address from, address to, uint256 v) → bool` | `spender` mueve tokens de `from` |

**Eventos obligatorios:**

```solidity
event Transfer(address indexed from, address indexed to, uint256 value);
event Approval(address indexed owner, address indexed spender, uint256 value);
```

**Opcionales pero universales:** `name()`, `symbol()`, `decimals()`.

### Lo que ERC20 realmente es por dentro

Esto suele sorprender: **un token ERC20 no es un objeto que se mueve.** No hay "monedas". Hay
una tabla:

```solidity
mapping(address => uint256) private _balances;
```

Eso es todo. `transfer` resta de una entrada y suma a otra. Un "token" es un número en un
diccionario dentro del almacenamiento de un contrato. Tu billetera no *contiene* tus CCL; el
contrato CCL contiene una fila que dice que tu dirección tiene tal número.

### Por qué existe `approve` / `transferFrom`

Porque un contrato no puede iniciar transacciones (sección 2). Si querés que un contrato de
intercambio tome tus tokens, no puede "ir a buscarlos". Entonces el patrón es de dos pasos:
vos autorizás un monto, y después el contrato lo retira.

**Ese par es exactamente el que rompe una política de transferencia mal implementada**, y es
el motivo técnico de una de las decisiones centrales de CriptoClase (sección 8, capa 1).

### El par `decimals` / enteros

La EVM no tiene números con coma. Un token con 18 decimales representa 1.5 tokens como el
entero `1500000000000000000`. `decimals()` no cambia la aritmética: es **metadata para que la
interfaz sepa dónde dibujar la coma**.

CriptoClase devuelve `0`. Media participación en clase no existe.

---

## 4. Qué es la ABI

### El problema

La cadena no entiende `decimals()`. Un contrato desplegado es bytecode. Lo único que recibe es
una tira de bytes llamada **calldata**, y lo único que devuelve es otra tira de bytes.

La **ABI** (Application Binary Interface) es la descripción en JSON que permite traducir entre
esos dos mundos: de una llamada con nombre y argumentos tipados, a bytes; y de los bytes de
respuesta, de vuelta a valores tipados.

**Sin la ABI, la dirección del contrato desplegado es inútil.** Sabés dónde está el programa,
pero no sabés cómo hablarle.

### Cómo se codifica una llamada

Una entrada de ABI se ve así:

```json
{
  "type": "function",
  "name": "balanceOf",
  "inputs":  [{ "name": "account", "type": "address" }],
  "outputs": [{ "name": "", "type": "uint256" }],
  "stateMutability": "view"
}
```

Con eso, un cliente construye la calldata en dos partes:

**1. El selector de función — 4 bytes.**

Se toma la firma canónica (nombre + tipos, sin nombres de parámetros ni espacios), se le aplica
`keccak256`, y se conservan los primeros 4 bytes:

```
keccak256("balanceOf(address)")  →  0x70a08231…
selector                          =  0x70a08231
```

Ejemplos que vas a reconocer en cualquier explorador de bloques:

| Firma | Selector |
| --- | --- |
| `decimals()` | `0x313ce567` |
| `balanceOf(address)` | `0x70a08231` |
| `transfer(address,uint256)` | `0xa9059cbb` |

**2. Los argumentos — palabras de 32 bytes.**

Cada argumento se rellena a 32 bytes. Una dirección son 20 bytes, así que se completa con 12
bytes de ceros a la izquierda.

Llamar `balanceOf(0x5505…b9c6)` produce:

```
0x70a08231                                                          ← selector (4 bytes)
  0000000000000000000000005505 2a656005dceb74a2a66cc4e96c67cf35b9c6 ← argumento (32 bytes)
```

Eso, y nada más que eso, es lo que viaja a la cadena. El contrato mira los primeros 4 bytes,
decide a qué función saltar, y lee el resto como argumentos.

Los tipos dinámicos (`string`, `bytes`, arreglos) usan un esquema de *cabeza y cola*: en la
posición del argumento va un desplazamiento, y el contenido real se ubica más adelante. Por eso
`createReward(string,uint256,uint256)` produce una calldata más larga de lo que parecería.

### La ABI también describe eventos y errores

**Eventos.** Un evento emitido queda en el log del recibo de la transacción, no en el
almacenamiento. Se guarda como *topics* más *data*:

- `topic[0]` = `keccak256` completo de la firma del evento
- `topic[1..3]` = los parámetros marcados `indexed`
- `data` = todo lo demás, codificado igual que los argumentos

Marcar `indexed` es lo que permite **filtrar** por ese campo. Por eso en CriptoClase
`ParticipationRewarded(address indexed student, uint256 amount)` tiene `student` indexado:
poder pedir "todas las participaciones de este alumno" es justamente el caso de uso.

El límite es de 3 parámetros indexados por evento, y los tipos dinámicos indexados se guardan
como su hash, no como su valor — indexás para filtrar, no para leer.

**Errores personalizados.** Funcionan igual que las funciones: al revertir, el contrato
devuelve el selector del error más sus argumentos codificados.

```solidity
error RewardOutOfStock(uint256 rewardId);
```

Esto es más barato que un `require` con string, y —más importante— lleva **datos
estructurados** que el front end puede decodificar y usar para tomar decisiones, en lugar de
una frase que solo sirve para mostrarse.

### Por qué `as const` es estructural en este proyecto

En `dapp/src/contracts/criptoClaseToken.ts` la ABI se exporta con `as const`.

No es cosmético. Sin eso, TypeScript ensancha los literales a `string` y wagmi **pierde toda la
inferencia**: no hay autocompletado de nombres de función, ni argumentos tipados, ni tipos de
retorno.

Lo comprobamos a propósito: con `as const`, un `functionName` inventado produce un error
`TS2322` que lista la unión exacta de funciones de lectura válidas. Sin `as const`, ese mismo
error compila sin protestar.

---

## 5. Cómo se unen los contratos entre sí

Hay tres formas de que un contrato use código de otro, y confundirlas trae problemas.

### Herencia — un solo contrato desplegado

```solidity
contract CriptoClaseToken is ERC20Capped, Ownable { … }
```

Esto **no** despliega tres contratos. El compilador aplana toda la jerarquía en un único
bytecode, con un solo almacenamiento y una sola dirección. Es composición en tiempo de
compilación.

Solidity resuelve la jerarquía con **linearización C3**: el orden en que se escriben las bases
importa, y se recorre de derecha a izquierda. Es lo que hace que `super._update(...)` en
CriptoClaseToken llame a la implementación de `ERC20Capped`, que a su vez llama a la de `ERC20`.

Esa cadena de `super` es exactamente cómo se conectan las capas del token:

```
CriptoClaseToken._update()   ← la política de transferencia propia
        ↓ super
ERC20Capped._update()        ← verifica el tope de emisión
        ↓ super
ERC20._update()              ← mueve los saldos de verdad
```

**Sobrescribir sin llamar a `super` rompe silenciosamente las bases.** Si CriptoClaseToken
olvidara el `super._update(...)` del final, nadie recibiría tokens nunca y no habría error.

### Llamadas externas — dos contratos separados

Si el contrato A tiene la dirección de B y su ABI, puede llamarlo. Esa llamada es una
transacción interna real: cambia de contexto, y en B, `msg.sender` es A y no el usuario
original.

CriptoClase no hace llamadas externas hoy. Es deliberado: cada llamada externa es una
superficie de reentrada.

### Librerías — código compartido y sin estado

`library` es código reutilizable sin almacenamiento propio. Puede embeberse (`internal`) o
enlazarse (`external`, `delegatecall`). En este proyecto no usamos ninguna directamente.

### Por qué usamos OpenZeppelin

`ERC20`, `ERC20Capped` y `Ownable` son de OpenZeppelin, no escritos a mano. Un token ERC20
escrito desde cero es un ejercicio didáctico razonable y una decisión de producción muy mala:
esas implementaciones están auditadas, tienen años de uso y cubren casos límite que no vas a
anticipar. Lo propio del proyecto es el **dominio**, no la aritmética de saldos.

---

## 6. Cómo se comunica la web app con la cadena

Cinco piezas, cada una con una responsabilidad.

```
┌──────────────────────────────────────────────────────────────────────┐
│ React / Next.js         componentes, estado de UI                    │
├──────────────────────────────────────────────────────────────────────┤
│ wagmi                   hooks de React: caché, reintentos, reactividad│
├──────────────────────────────────────────────────────────────────────┤
│ viem                    codifica y decodifica con la ABI              │
├──────────────────────────────────────────────────────────────────────┤
│ JSON-RPC                el protocolo de red hacia el nodo             │
├──────────────────────────────────────────────────────────────────────┤
│ Nodo Ethereum           ejecuta la EVM, guarda el estado              │
└──────────────────────────────────────────────────────────────────────┘
```

### JSON-RPC — el protocolo real

Un nodo Ethereum expone una API JSON-RPC por HTTP o WebSocket. Todo lo que hace una dApp pasa
por ahí. Los métodos que importan:

| Método | Para qué |
| --- | --- |
| `eth_call` | Ejecutar una lectura sin gastar gas ni cambiar el estado |
| `eth_sendTransaction` | Enviar una escritura (la billetera la firma) |
| `eth_sendRawTransaction` | Enviar una transacción ya firmada |
| `eth_getBalance` | Saldo de moneda nativa (ETH), no de tokens |
| `eth_chainId` | En qué red estamos |
| `eth_getLogs` | Leer eventos pasados |

Una lectura de saldo se ve, en crudo, así:

```json
{
  "jsonrpc": "2.0",
  "method": "eth_call",
  "params": [{
    "to":   "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    "data": "0x70a082310000000000000000000000005505…b9c6"
  }, "latest"],
  "id": 1
}
```

Fijate que `data` es exactamente la calldata que construimos en la sección 4. **Esa es la
unión.** La ABI produce esos bytes, y JSON-RPC los transporta.

### La billetera — EIP-1193

MetaMask inyecta un objeto en la página: `window.ethereum`. La forma de ese objeto la define el
**EIP-1193**, y expone esencialmente un método:

```js
window.ethereum.request({ method: "eth_requestAccounts" })
```

La billetera hace dos cosas y solo dos:

1. **Custodia la clave privada y firma.** La clave nunca toca tu página. Nunca.
2. **Actúa de proveedor JSON-RPC**, reenviando los pedidos al nodo.

Conectar una billetera **no es iniciar sesión.** No hay servidor, no hay sesión, no hay
contraseña verificada contra nada. Conectar solo significa que la extensión te dejó ver una
dirección. La única prueba real de identidad en la cadena es una **firma**, y solo aparece
cuando se envía una transacción.

Esta distinción es la que define el rediseño pendiente de la sección 13.

### viem — la capa de traducción

viem toma la ABI y hace el trabajo de la sección 4: arma el selector, codifica los argumentos,
envía por JSON-RPC, y decodifica la respuesta a tipos de TypeScript.

Aquí aparece el detalle de los 256 bits: `uint256` supera `Number.MAX_SAFE_INTEGER`, así que
viem devuelve `bigint`. Consecuencias concretas en este proyecto:

- Los literales se escriben `0n`, `10_000n`
- El `target` de `tsconfig` tuvo que pasar de **ES2017 a ES2020**; por debajo de eso los
  literales BigInt son un error duro (`TS2737`), y `create-next-app` todavía genera ES2017
- No se pueden comparar `bigint` con `number` sin convertir

> Detalle que costó tiempo: la caché incremental de `tsc` enmascaró esa corrección. Siguió
> reportando el error viejo hasta que borramos `tsconfig.tsbuildinfo`. Nunca vuelvas a
> diagnosticar un error repetido de `tsc` justo después de cambiar la configuración sin limpiar
> la caché primero.

### wagmi — los hooks de React

wagmi envuelve viem con hooks y una caché de TanStack Query.

| Hook | Para qué |
| --- | --- |
| `useConnection()` | Devuelve `{ address, status, chainId }` |
| `useConnect()` / `useDisconnect()` | Conectar y desconectar la billetera |
| `useReadContract()` | Una lectura |
| `useReadContracts()` | Varias lecturas |
| `useWriteContract()` | Una escritura |
| `useWaitForTransactionReceipt()` | Esperar a que se mine |
| `useSwitchChain()` | Cambiar (o agregar) de red en la billetera |

**Dos cosas que hay que saber y no son obvias:**

**`useReadContract` no observa la cadena.** Lee una vez y sirve desde la caché. Si el estado
cambia desde afuera de la aplicación, no se actualiza nada hasta que algo invalide esa caché.
Por eso el saldo y el catálogo pasan `refetchInterval`. Asumir que estos hooks son
suscripciones en vivo es un error muy fácil de cometer.

**wagmi v3 deprecó `useAccount` en favor de `useConnection`.** Prácticamente todos los
tutoriales en línea siguen mostrando `useAccount`. Esto lo verificamos directamente en el
`.d.ts` instalado, no lo asumimos.

### Una escritura tiene tres estados distintos

Confundirlos es el error clásico de una dApp.

1. **Esperando la firma** — el popup de la billetera está abierto (`isPending`)
2. **Minando** — firmada y transmitida, todavía no incluida en un bloque (`isConfirming`)
3. **Final** — minada y confirmada (`isSuccess`)

Cada escritura de esta dApp rastrea los tres, combinando `useWriteContract` con
`useWaitForTransactionReceipt`.

---

## 7. El recorrido completo de un click

Un alumno aprieta "Redeem" en un premio con id 2. Esto es todo lo que pasa, en orden.

```
 1. React        onClick → writeContract({ functionName: "redeem", args: [2n] })
                 │
 2. wagmi        busca "redeem" en la ABI, valida los argumentos contra sus tipos
                 │
 3. viem         keccak256("redeem(uint256)") → selector 4 bytes
                 codifica 2n como palabra de 32 bytes
                 calldata = 0x…selector… + 0x…0002
                 │
 4. EIP-1193     window.ethereum.request({
                   method: "eth_sendTransaction",
                   params: [{ from, to: <dirección del contrato>, data: <calldata> }]
                 })
                 │
 5. MetaMask     muestra el popup. El usuario firma con su clave privada.
                 La clave NUNCA sale de la extensión.
                 │
 6. JSON-RPC     la transacción firmada viaja al nodo en 127.0.0.1:8545
                 │
 7. Nodo         la valida, la incluye en un bloque, ejecuta la EVM
                 │
 8. EVM          entra a redeem(2):
                   ¿existe el premio?        → si no: revert RewardNotFound
                   ¿está activo?             → si no: revert RewardNotAvailable
                   ¿hay stock?               → si no: revert RewardOutOfStock
                   stock -= 1
                   guarda Redemption{ student, rewardId, cost, Pending }
                   _burn(msg.sender, cost)
                     └→ _update(alumno, 0x0, cost)
                          isBurn = true → la política deja pasar
                          ¿saldo suficiente? → si no: revert ERC20InsufficientBalance
                   emit RewardRedeemed(...)
                 │
 9. Recibo       el nodo devuelve el recibo con los logs de los eventos
                 │
10. wagmi        useWaitForTransactionReceipt resuelve → isSuccess
                 │
11. Polling      el refetchInterval del saldo y del catálogo trae el estado nuevo
                 │
12. React        vuelve a renderizar: menos CCL, menos stock
```

**El punto que importa:** los pasos 1 a 6 son conveniencia. El paso 8 es la verdad. Cualquiera
puede saltarse todo el front end y llamar al contrato directamente — y el resultado tiene que
ser el mismo. De eso trata la sección 10.

---
---

# Parte II — El proyecto

## 8. Las cuatro capas

```
┌──────────────────────────────────────────────────────────────┐
│  Capa 4 — dApp              dapp/  (Next.js 16, React 19)    │
│  hooks de wagmi · MetaMask · lecturas y escrituras           │
└───────────────────────────┬──────────────────────────────────┘
                            │  ABI + dirección (archivo generado)
┌───────────────────────────┴──────────────────────────────────┐
│  Capa 3 — Puente            scripts/sync-contract.mjs        │
│  convierte la salida de Hardhat en un módulo TypeScript      │
└───────────────────────────┬──────────────────────────────────┘
                            │  artifacts/ + ignition/deployments/
┌───────────────────────────┴──────────────────────────────────┐
│  Capa 2 — Herramientas      Hardhat 3 · viem · Ignition      │
│  compilar · testear · desplegar                              │
└───────────────────────────┬──────────────────────────────────┘
                            │  bytecode
┌───────────────────────────┴──────────────────────────────────┐
│  Capa 1 — Contrato          contracts/CriptoClaseToken.sol   │
│  el ÚNICO lugar donde se hacen cumplir las reglas            │
└──────────────────────────────────────────────────────────────┘
```

La confianza corre **solo hacia arriba**. La capa 1 no asume nada de las capas superiores. La
dApp puede ser evitada, modificada o reemplazada; el contrato sigue en pie.

---

### Capa 1 — El contrato

`contracts/CriptoClaseToken.sol`, Solidity 0.8.28, sobre OpenZeppelin 5.

```solidity
contract CriptoClaseToken is ERC20Capped, Ownable
```

| Base | Qué aporta |
| --- | --- |
| `ERC20` | saldos, `transfer`, `approve`/`transferFrom`, evento `Transfer` |
| `ERC20Capped` | un techo duro de `totalSupply`, verificado en cada emisión |
| `Ownable` | una única dirección `owner()` y el modificador `onlyOwner` |

El docente **es** el owner. No hay un sistema de roles aparte, porque en este dominio hay
exactamente un actor privilegiado.

#### La API pública

**Solo docente (`onlyOwner`):**

| Función | Propósito |
| --- | --- |
| `rewardParticipation(address student, uint256 amount)` | Acuña CCL a un alumno y emite `ParticipationRewarded` |
| `createReward(string name, uint256 cost, uint256 stock)` | Pone un artículo en la tienda, devuelve su id |
| `setRewardActive(uint256 rewardId, bool active)` | Saca un artículo de la estantería, o lo repone |
| `fulfillRedemption(uint256 redemptionId)` | Confirma que el premio se entregó físicamente |

**Cualquiera:**

| Función | Propósito |
| --- | --- |
| `redeem(uint256 rewardId)` | Quema el costo del llamante y registra un canje `Pending` |
| `rewardCount()` / `getReward(id)` | Leer el catálogo |
| `redemptionCount()` / `getRedemption(id)` | Leer el historial de canjes |

#### Las dos estructuras de datos

```solidity
struct Reward     { string name; uint256 cost; uint256 stock; bool active; }
struct Redemption { address student; uint256 rewardId; uint256 cost; RedemptionStatus status; }
```

Ambas viven en arreglos `private`. **La posición en el arreglo es el id**, y nunca se borra
nada — por eso los ids son estables para siempre, y por eso existe `setRewardActive` en lugar
de un `deleteReward`. Un canje pasado tiene que seguir apuntando a algo real.

`Redemption.cost` es una **foto** tomada en el momento del canje. Si después el docente cambia
el precio, el registro histórico sigue diciendo lo que realmente se pagó.

#### El almacenamiento en cadena no se puede recorrer

No existe una llamada del tipo "dame todos los premios", porque los mappings y arreglos de
Solidity no ofrecen enumeración barata a un llamante externo. La forma estándar es **contador
más getter indexado**: `rewardCount()` y después `getReward(0..n)`. La dApp hace exactamente
eso.

Además, esta cadena no tiene `Multicall3` desplegado, así que `useReadContracts` degrada a un
`eth_call` por artículo. Aceptable para un catálogo de aula; no para miles de artículos.

#### La política de transferencia — las 10 líneas más importantes del repositorio

```solidity
function _update(address from, address to, uint256 value) internal override {
    bool isMint = from == address(0);
    bool isBurn = to == address(0);
    address teacher = owner();

    if (!isMint && !isBurn && from != teacher && to != teacher) {
        revert PeerTransferNotAllowed(from, to);
    }

    super._update(from, to, value);
}
```

Los alumnos no pueden mandarse CCL entre ellos. Docente→alumno y alumno→docente pasan;
alumno→alumno revierte.

**Por qué:** si los alumnos pudieran comerciar, un saldo dejaría de probar que algo se ganó. Un
alumno podría *comprar* participaciones. El único significado del token se evapora.

**Por qué en `_update` y no en `transfer()`:** `_update` es el único punto de estrangulamiento
por el que pasa todo movimiento de tokens — `transfer`, `transferFrom`, `_mint` y `_burn`
terminan todos ahí. Proteger solo `transfer()` dejaría abierta de par en par la ruta
`approve` + `transferFrom` de la sección 3, y dos alumnos podrían comerciar a espaldas del
docente con la política técnicamente "puesta".

> La lección general: **hacé cumplir los invariantes en el punto más angosto por el que pasa
> todo camino**, no en la entrada que resulta más obvia.

---

### Capa 2 — Las herramientas (Hardhat)

`hardhat.config.ts` declara dos redes con trabajos muy distintos:

| Red | Tipo | Para qué |
| --- | --- | --- |
| `hardhat` | `edr-simulated` | La suite de tests. Una EVM en memoria — sin nodo que arrancar, sin cuentas que fondear, estado fresco por test |
| `localhost` | `http` en `127.0.0.1:8545` | El nodo independiente. Sobrevive al proceso, así que el estado persiste y MetaMask puede conectarse |

En Hardhat 3 la red `localhost` **no es implícita** — necesita esa entrada explícita. Notá que
no declara `accounts`: una red http sin ellas usa las cuentas desbloqueadas del propio nodo,
así que **ninguna clave privada vive jamás en el archivo de configuración**.

#### Tests — 35, todos en verde

| Archivo | Tests | Cubre |
| --- | --- | --- |
| `test/CriptoClaseToken.ts` | 15 | Metadata, emisión, el tope, la política de transferencia |
| `test/RewardShop.ts` | 20 | Gestión del catálogo, canje, entrega, cada revert |

Se ejecutan con `npm test`, contra la EVM en memoria, así que son rápidos y no necesitan un
nodo corriendo.

#### Despliegue — Hardhat Ignition

`ignition/modules/CriptoClaseToken.ts`:

```ts
const teacher = m.getAccount(0);
const maxSupply = m.getParameter("maxSupply", 10_000n);
const token = m.contract("CriptoClaseToken", [teacher, maxSupply]);
```

Ignition es declarativo: describís el despliegue que querés, y él resuelve qué falta hacer y
registra lo que ya hizo. Volver a ejecutarlo no vuelve a desplegar a ciegas.

**La cuenta que ejecuta el despliegue se convierte en el docente.** Es consecuencia de pasar
`m.getAccount(0)` al constructor, y es justamente el diseño que está bajo revisión (sección 13).

---

### Capa 3 — El puente (sincronización de la ABI)

`scripts/sync-contract.mjs` lee dos archivos que genera Hardhat y escribe uno que la dApp
importa:

```
artifacts/…/CriptoClaseToken.json            ──┐
                                               ├──▶  dapp/src/contracts/criptoClaseToken.ts
ignition/deployments/chain-31337/               │      (dirección + ABI, con `as const`)
  deployed_addresses.json                    ──┘
```

El archivo generado no se edita jamás a mano. `npm run deploy:local` encadena la sincronización
automáticamente, porque "redesplegar y después acordarse de actualizar la dirección" es
precisamente el paso que se olvida — y una dirección vieja produce lecturas que devuelven nada
en silencio, sin ningún error visible.

---

### Capa 4 — La dApp (Next.js + wagmi)

`dapp/` — Next.js 16.2.12, React 19.2.4, TypeScript, Tailwind, App Router.

| Archivo | Rol |
| --- | --- |
| `src/lib/wagmi.ts` | Configuración de wagmi: **solo** la cadena hardhat, conector `injected()` |
| `src/lib/token.ts` | El par `{ address, abi }` que se esparce en cada hook, más los tipos espejados |
| `src/app/providers.tsx` | `WagmiProvider` + `QueryClientProvider` |
| `src/app/page.tsx` | Estados de la billetera, saldo, detección de rol, composición |
| `src/components/RewardForm.tsx` | Docente: premiar una participación |
| `src/components/CreateRewardForm.tsx` | Docente: agregar un artículo al catálogo |
| `src/components/RewardCatalog.tsx` | Todos: navegar y canjear |

#### Solo hay una cadena configurada

```ts
export const wagmiConfig = createConfig({
  chains: [hardhat],
  connectors: [injected()],
  transports: { [hardhat.id]: http() },
});
```

Agregar mainnet acá sería un **error de dominio**, no una simple decisión de configuración. CCL
no debe ser alcanzable en una red pública.

#### Los tres estados de la billetera, tratados explícitamente

1. **Sin extensión instalada** — se verifica dentro de un `useEffect`, nunca durante el render.
   El servidor no tiene `window`, así que leerlo mientras se renderiza provoca un desajuste de
   hidratación.
2. **Conectado a la red equivocada** — ofrece `switchChain`. Como la cadena `hardhat` de viem
   trae `rpcUrls` y `nativeCurrency`, MetaMask puede *agregar* la red desde ese botón
   (`wallet_addEthereumChain`), eliminando un paso de configuración manual.
3. **Conectado correctamente** — la aplicación se muestra.

#### Detección de rol

```ts
const isTeacher = Boolean(address) && owner?.toLowerCase() === address?.toLowerCase();
```

Las direcciones se comparan sin distinguir mayúsculas porque una cadena con checksum EIP-55 y
la misma en minúsculas son la misma dirección.

---

## 9. Decisiones de diseño y su porqué

### `decimals()` devuelve 0

```solidity
function decimals() public pure override returns (uint8) { return 0; }
```

ERC20 usa 18 por defecto. Media participación en clase no existe, así que 18 decimales harían
que un estado inválido fuera *representable*. Devolver 0 lo vuelve imposible de expresar.

Beneficio derivado: la interfaz pasa `BigInt(amount)` sin escalar nada en ninguna parte.

### El tope de emisión es inmutable

`ERC20Capped(maxSupply)` se fija en el constructor y no puede cambiar nunca. La cantidad total
de participaciones que pueden existir es una decisión que se toma una sola vez, al desplegar.
Por defecto: 10 000.

### Canjear **quema** los tokens en lugar de pagarle al docente

```solidity
_burn(msg.sender, cost);
```

Si el canje transfiriera CCL al docente, `totalSupply` solo crecería y significaría
"participaciones otorgadas alguna vez". Quemar hace que signifique **"participaciones ganadas
y todavía no gastadas"** — un número que sí sirve de algo.

### `redeem` es una sola transacción, no "transferí y después contanos por qué"

El pago y la intención viajan juntos. Una `transfer` pelada del monto correcto movería el
dinero sin dejar registro de qué se pretendía comprar, y reconciliar eso después es adivinar.

### `ParticipationRewarded` existe aunque ERC20 ya emita `Transfer`

`Transfer(0x0, student, amount)` prueba que se acuñaron tokens. No puede expresar *por qué*. El
historial de la clase se construye a partir del evento de dominio, no del contable.

### Errores personalizados en lugar de strings en `require`

Más baratos, y —lo importante— llevan datos estructurados que el front end puede decodificar,
como se explicó en la sección 4.

### Los canjes quedan `Pending` hasta que el docente confirma

El premio es un objeto físico que se entrega en un aula. La cadena no puede observar eso
(sección 1), así que `fulfillRedemption` es la atestación en cadena del docente de que ocurrió.
El registro queda abierto hasta entonces, deliberadamente.

---

## 10. Modelo de seguridad

**La interfaz no es una frontera de seguridad.** `RewardForm` se le oculta a quien no es
docente puramente por usabilidad. Esto lo demostramos en lugar de afirmarlo: firmamos
`rewardParticipation` desde una cuenta que no era el owner, sin interfaz de por medio, y el
contrato la rechazó con `OwnableUnauthorizedAccount`.

| Regla | La hace cumplir | Participación del front end |
| --- | --- | --- |
| Solo el docente acuña | `onlyOwner` en `rewardParticipation` | Ninguna |
| Solo el docente gestiona el catálogo | `onlyOwner` | Ninguna |
| Los alumnos no comercian entre sí | El override de `_update` | Ninguna |
| La emisión nunca supera el tope | `ERC20Capped` | Ninguna |
| No podés gastar CCL que no tenés | `_burn` → `ERC20InsufficientBalance` | Ninguna |
| No podés canjear un premio inactivo o sin stock | Las guardas de `redeem` | Botón deshabilitado *por cortesía* |

La garantía de cada fila sobrevive a que alguien abra la consola y llame al contrato
directamente.

---

## 11. Puesta en marcha

```bash
# 1. Instalar dependencias (raíz = contratos, dapp/ = front end)
npm install
cd dapp && npm install && cd ..

# 2. Compilar y correr la suite de tests (35 tests, no requiere nodo)
npm run build
npm test

# 3. Arrancar la cadena local — dejar corriendo (puerto 8545)
npm run node

# 4. Desplegar + sincronizar la ABI en la dApp, en una segunda terminal
npm run deploy:local

# 5. Sembrar un catálogo de demostración y acreditar CCL a una dirección
npm run seed:shop
npm run reward -- <direccion-alumno> <cantidad>

# 6. Arrancar el front end — dejar corriendo (puerto 3000)
cd dapp && npm run dev
```

> **La cadena local no guarda estado en disco.** Si parás `npm run node`, se pierde todo
> despliegue, saldo y canje. Reiniciar implica volver a desplegar y volver a sembrar. No es un
> error: es lo que una cadena de desarrollo en memoria es.

Para usar el panel del docente desde el navegador, importá la cuenta #0 de Hardhat en MetaMask
— esa cuenta es la que ejecutó el despliegue y, por lo tanto, la owner.

---

## 12. Estructura del proyecto y scripts

```
Billetera/
├── contracts/
│   └── CriptoClaseToken.sol        # Todo el dominio. ~270 líneas, muy documentado.
├── test/
│   ├── CriptoClaseToken.ts         # 15 tests — token, tope, política de transferencia
│   └── RewardShop.ts               # 20 tests — catálogo, canje, entrega
├── ignition/
│   └── modules/CriptoClaseToken.ts # Despliegue declarativo
├── scripts/
│   ├── sync-contract.mjs           # salida de Hardhat ──▶ módulo tipado de la dApp
│   ├── reward.mjs                  # ayuda de desarrollo: acuñar CCL a una dirección
│   └── seed-shop.mjs               # ayuda de desarrollo: crear un catálogo de demo
├── dapp/
│   └── src/
│       ├── app/                    # page.tsx, providers.tsx, layout
│       ├── components/             # RewardForm, CreateRewardForm, RewardCatalog
│       ├── contracts/              # GENERADO — no editar
│       └── lib/                    # configuración de wagmi, dirección+abi, tipos
├── hardhat.config.ts
└── package.json
```

Deliberadamente **fuera del control de versiones** (ver `.gitignore`): `artifacts/`, `cache/`,
`types/` e `ignition/deployments/chain-31337/`. Todos se regeneran con `npm run build` y
`npm run deploy:local`, y los artifacts cargan el bytecode completo del contrato.

### Scripts

Desde la raíz del repositorio:

| Comando | Qué hace |
| --- | --- |
| `npm run build` | `hardhat compile` |
| `npm test` | La suite de 35 tests contra la EVM en memoria |
| `npm run node` | Nodo JSON-RPC independiente en `127.0.0.1:8545` (queda corriendo) |
| `npm run deploy:local` | Despliega con Ignition **y** sincroniza la ABI en la dApp |
| `npm run sync:contract` | Regenerar a mano el módulo de contrato de la dApp |
| `npm run reward` | Ayuda de desarrollo: acuñar CCL a una dirección |
| `npm run seed:shop` | Ayuda de desarrollo: crear un catálogo de demostración |
| `npm run clean` | `hardhat clean` |

Desde `dapp/`: `npm run dev`, `npm run build`, `npm run lint`.

---

## 13. Lo que todavía no está construido

Huecos conocidos y deliberados, no descuidos.

- **La inicialización del docente está en revisión.** Hoy quien despliega queda fijado como
  owner en el constructor. La alternativa en estudio es que un docente se registre en tiempo de
  ejecución. Antes hay que enfrentar dos cosas: **no existe el concepto de inicio de sesión en
  la cadena** (sección 6 — sin servidor y sin sesión, conectar una billetera solo afirma una
  dirección), y un `claimTeacher()` en tiempo de ejecución tiene el riesgo clásico de
  *front-running*: cualquiera que vea esa transacción en el mempool puede enviar la suya con
  más gas y quedarse con el rol.
- **`fulfillRedemption` no tiene interfaz.** El contrato lo soporta y está testeado; el panel
  del docente todavía no lo expone.
- **El historial de canjes no se muestra.** `redemptionCount` / `getRedemption` están en la
  cadena y el front end no los usa.
- **Falta decidir la política de gas para una red privada real.** Los alumnos necesitan moneda
  nativa para canjear, lo que es mala experiencia de uso. La solución habitual es un precio de
  gas en cero (sección 2).
- **`scripts/reward.mjs` y `scripts/seed-shop.mjs` son temporales.** Deberían borrarse cuando el
  panel del docente los reemplace por completo.
