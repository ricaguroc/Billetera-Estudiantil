# CriptoClase (CCL)

Token educativo de recompensa por participación, con una tienda de premios en cadena.

El docente premia la participación acuñando CCL a la cuenta de un alumno. Los alumnos gastan
esos tokens en un catálogo de premios que el docente publica. Cada premio y cada canje quedan
registrados en la cadena, de modo que el historial de la clase es auditable y nadie puede
reescribirlo en silencio.

**Un CCL significa exactamente una participación validada por el docente.** Esa frase es todo
el modelo de dominio, y casi cada decisión de este repositorio existe para mantenerla
verdadera.

CCL no tiene valor económico y no está pensado para comerciarse. Está diseñado para correr en
una red privada, nunca en una pública.

> **Nota sobre el idioma:** este documento está en español porque es material de estudio. El
> código, los comentarios, los identificadores, la NatSpec y los textos de la interfaz están
> en inglés, y así deben permanecer.

---

## Índice

**Parte I — La teoría, en corto**
1. [Qué es un contrato inteligente](#1-qué-es-un-contrato-inteligente)
2. [Cuentas, transacciones y gas](#2-cuentas-transacciones-y-gas)
3. [Qué es realmente un token ERC20](#3-qué-es-realmente-un-token-erc20)
4. [La ABI: cómo se le habla al contrato](#4-la-abi-cómo-se-le-habla-al-contrato)
5. [Cómo llega la web app a la cadena](#5-cómo-llega-la-web-app-a-la-cadena)

**Parte II — Cómo funciona esta aplicación**
6. [Las cuatro capas](#6-las-cuatro-capas)
7. [Identidad sin billetera](#7-identidad-sin-billetera)
8. [El recorrido de una clase](#8-el-recorrido-de-una-clase)
9. [Decisiones de diseño y su porqué](#9-decisiones-de-diseño-y-su-porqué)
10. [Modelo de seguridad](#10-modelo-de-seguridad)

**Parte III — Manos a la obra**
11. [Puesta en marcha](#11-puesta-en-marcha)
12. [Estructura y scripts](#12-estructura-y-scripts)
13. [Lo que todavía no está](#13-lo-que-todavía-no-está)

---

# Parte I — La teoría, en corto

## 1. Qué es un contrato inteligente

Un programa que vive en una dirección de la cadena. No corre en un servidor: corre en **todos
los nodos de la red a la vez**, cada uno ejecutando las mismas instrucciones sobre el mismo
estado y llegando al mismo resultado. Eso es lo que hace que nadie tenga que confiar en nadie.

Tres consecuencias que hay que tener claras desde el principio:

- **Su estado es público.** Todo lo que guarda lo puede leer cualquiera con acceso a la red.
  No existe un campo privado. `private` en Solidity le impide a *otro contrato* leerlo, no a
  una persona con un cliente RPC.
- **Su código es inmutable.** Una vez desplegado, no se edita. Corregir un error significa
  desplegar otro contrato en otra dirección.
- **No hace nada solo.** No tiene reloj ni tareas programadas. Solo despierta cuando alguien
  le manda una transacción.

Se escribe en Solidity, se compila a bytecode y ese bytecode lo ejecuta la **EVM**, la máquina
virtual que todos los nodos implementan igual.

## 2. Cuentas, transacciones y gas

Hay **dos tipos de cuenta** y confundirlos es el error más común:

| | Cuenta externa (EOA) | Cuenta de contrato |
|---|---|---|
| La controla | quien tenga la clave privada | su propio código |
| Puede iniciar una transacción | **sí** | no |
| Tiene código | no | sí |

Toda transacción nace sí o sí en una EOA. Un contrato solo reacciona.

**Leer no es lo mismo que escribir.**

- **Leer** (`balanceOf`, `getReward`) se resuelve en un solo nodo, no se propaga, no cuesta
  nada y es instantáneo. No hay firma.
- **Escribir** (`redeem`, `rewardParticipation`) es una transacción: hay que firmarla con la
  clave privada, se propaga a toda la red, entra en un bloque y cuesta **gas**.

**El gas** no es un impuesto arbitrario. La EVM es Turing-completa, así que no hay forma
matemática de saber de antemano si un programa termina. El gas resuelve eso por la fuerza:
cada instrucción consume una cantidad fija, la transacción trae un límite, y cuando se agota
la ejecución muere. **La terminación deja de ser un problema teórico y pasa a ser un problema
de presupuesto.**

Y algo central: **revertir es atómico**. Si una transacción falla a mitad de camino, todos los
cambios de estado se deshacen como si nunca hubieran ocurrido. No existe el estado a medias.

## 3. Qué es realmente un token ERC20

Acá hay una intuición que casi todo el mundo trae mal.

**Un token no es un objeto.** No hay "monedas" viajando. Un ERC20 es, por dentro, poco más que
esto:

```solidity
mapping(address => uint256) private _balances;
```

Una planilla. Tu "balance" es un número asociado a tu dirección en la memoria de **ese**
contrato. Transferir es restar de una fila y sumar en otra. Nada se mueve.

Entonces, ¿qué es ERC20? **Un acuerdo sobre nombres.** Es un estándar que dice: si tu contrato
expone estas funciones con estas firmas exactas (`balanceOf`, `transfer`, `approve`,
`transferFrom`, `totalSupply`) y emite estos eventos, entonces cualquier billetera, explorador
o exchange puede hablar con él sin conocerlo. No hay policía que lo imponga: es una interfaz
compartida, y su valor está en que todos la respetan.

Dos detalles que se malinterpretan seguido:

- **`decimals` es cosmético.** La EVM no tiene números con coma. Un token con 18 decimales
  guarda enteros gigantes y la interfaz les pone el punto al mostrarlos. **En CriptoClase
  `decimals()` devuelve 0**, porque media participación en clase no existe.
- **`approve`/`transferFrom` existen** porque un contrato no puede iniciar transacciones (ver
  §2). Si querés que un contrato mueva tus tokens, primero lo autorizás y después él tira del
  saldo.

## 4. La ABI: cómo se le habla al contrato

El contrato desplegado es bytecode. No sabe qué es `redeem`. Entonces, ¿cómo se lo llama?

Cuando mandás una transacción, el campo `data` lleva bytes armados así:

1. **Selector (4 bytes):** los primeros 4 bytes del `keccak256` de la firma de la función,
   por ejemplo `"redeem(uint256)"`. El contrato compara ese selector contra los suyos y salta
   al código correspondiente.
2. **Argumentos:** cada uno codificado en bloques de 32 bytes.

La **ABI** es el archivo JSON que describe ese mapa: qué funciones hay, qué tipos reciben, qué
devuelven, qué eventos y qué errores emiten. Es lo único que le permite a la web app traducir
`redeem(3)` a bytes, y traducir los bytes de vuelta a datos legibles.

Por eso en este repo la ABI **no se copia a mano**: el script `sync-contract.mjs` la extrae de
la compilación y la escribe en la dApp junto con la dirección desplegada. Se exporta con
`as const` para que TypeScript infiera los tipos exactos de cada función, y un nombre mal
escrito rompa en compilación en vez de en producción.

## 5. Cómo llega la web app a la cadena

La cadena habla **JSON-RPC sobre HTTP**. Todo lo demás son capas de comodidad encima:

```
Componente React
      ↓  wagmi        hooks con caché, polling y estados de carga
      ↓  viem         codifica/decodifica ABI, arma y firma transacciones
      ↓  JSON-RPC     eth_call, eth_sendRawTransaction, eth_getLogs…
      ↓
    Nodo
```

Un detalle que conviene tener presente: **una escritura tiene tres estados distintos**, no
dos. Enviada (tenés el hash), minada (entró en un bloque) y confirmada. La UI tiene que
distinguirlos o le va a mentir al usuario.

En una dApp típica acá habría una extensión de billetera (MetaMask) hablando por EIP-1193.
**En esta no.** Por qué, en §7.

---

# Parte II — Cómo funciona esta aplicación

## 6. Las cuatro capas

| Capa | Dónde | Qué hace |
|---|---|---|
| **1. Contrato** | `contracts/CriptoClaseToken.sol` | Las reglas. La única fuente de verdad. |
| **2. Herramientas** | `hardhat.config.ts`, `ignition/`, `test/` | Compila, testea y despliega. |
| **3. Puente** | `scripts/sync-contract.mjs` | Copia ABI + dirección a la dApp. |
| **4. dApp** | `dapp/` (Next.js + wagmi) | La pantalla que usan docente y alumnos. |

El contrato es `ERC20Capped` + `Ownable2Step`. El tope de emisión se fija en el constructor y
**es inmutable**. La transferencia de propiedad es en dos pasos: el docente entrante tiene que
aceptar, así una dirección mal tipeada no deja la clase huérfana para siempre.

## 7. Identidad sin billetera

Esta es la decisión que define el proyecto.

**El problema:** un alumno de secundaria no va a instalar MetaMask, ni guardar una frase de 12
palabras, ni comprar ETH para pagar gas. Si el primer paso es "instalá una extensión", no hay
proyecto.

**La solución:** en una cadena no hay login. No hay servidor, ni sesión, ni contraseña
verificada contra nada. Lo único que prueba identidad es una firma, y lo único que produce una
firma es una clave privada. Así que en vez de generar una clave y enfrentar el problema de
guardarla, **la recalculamos cada vez a partir de lo que la persona sabe**:

```
clave privada = PBKDF2-SHA256( secreto, salt, 600.000 iteraciones ) → 32 bytes
```

- **Alumno:** el secreto es `nombre normalizado + "@" + clave de la clase`. El nombre se
  normaliza (sin acentos, minúsculas, espacios colapsados) porque quien escriba "Pérez" una
  semana y "perez" la otra tiene que llegar a la misma cuenta — si no, sus participaciones
  desaparecen sin error y sin explicación.
- **Docente:** el secreto es una frase de 10 palabras que genera la app (256 palabras
  posibles, 1 byte aleatorio por palabra ⇒ **80 bits de entropía**).

Los *salts* son constantes públicas, no secretos: su trabajo es separar dominios, para que un
alumno y un docente que escriban lo mismo nunca caigan en la misma clave.

La **clave de la clase** viaja en el fragmento (`#...`) del link que reparte el docente. El
fragmento es la única parte de una URL que el navegador nunca manda al servidor. También actúa
como salt que separa una clase de otra: dos clases con la misma clave meterían a todos los
homónimos en la misma cuenta.

**Y el gas.** Estas cuentas nacen con cero ETH y no hay quien las fondee. Dos cosas hacen falta,
y la segunda es la que no es obvia:

1. La red se configura con `initialBaseFeePerGas: 0` — el gas se sigue midiendo (es lo que
   garantiza la terminación), pero **el precio es cero**.
2. **Aun así no alcanza:** viem ofrece por defecto una propina de 1 gwei, y una cuenta vacía no
   puede respaldar una oferta que nunca va a pagar. La transacción falla con *"Sender doesn't
   have enough funds"*. Por eso **toda** escritura pasa `maxFeePerGas: 0n` y
   `maxPriorityFeePerGas: 0n` (`useTokenWrite.ts`). Cualquier código nuevo que escriba tiene
   que hacer lo mismo.

Resultado: el alumno abre un link, escribe su nombre y ya tiene cuenta. Sin instalar nada, sin
fondos, sin frase que perder.

## 8. El recorrido de una clase

```
Alumno    register(nombre)                → se pone nombre a su dirección
Docente   rewardParticipation(dir, n)     → acuña n CCL   (solo el docente)
Alumno    redeem(rewardId)                → quema el costo + deja un registro Pending
Docente   fulfillRedemption(redemptionId) → confirma que entregó el premio
```

El canje **quema** los tokens en vez de mandárselos al docente. Así `totalSupply` sigue
significando "participaciones ganadas y todavía no gastadas", que es información útil, en vez
de acumularse en una cuenta donde no significa nada.

El registro queda **`Pending`** porque el premio cambia de manos en el aula, no en la cadena.
`fulfillRedemption` es la prueba en cadena de que la entrega ocurrió, y cierra el círculo que
`redeem` abrió. En la UI, el historial de canjes es justamente la pantalla donde el docente
toca **Mark as delivered**.

**El historial es público para toda la clase**, y es a propósito: `getRedemption` es una
función pública y los logs `RewardRedeemed` los lee cualquiera con la URL del nodo. Esconder
filas en la interfaz no las haría privadas — solo enseñaría que un libro mayor público es de
alguna manera discreto. No lo es.

## 9. Decisiones de diseño y su porqué

- **`decimals()` devuelve 0.** Media participación no existe. Hace que el estado inválido sea
  irrepresentable en vez de prohibirlo con una validación.
- **El tope de emisión es inmutable.** Un tope que el docente puede subir no es un tope.
- **`redeem` es una sola transacción**, no "transferí y después contanos qué querías". El pago
  y la intención viajan juntos; si no, quedaría el movimiento sin el motivo.
- **`ParticipationRewarded` existe aunque ERC20 ya emita `Transfer`.** Un `Transfer` desde la
  dirección cero dice que se acuñó algo, pero no dice *por qué*. El historial de la clase se
  arma con el evento propio.
- **Los alumnos no pueden transferirse entre sí.** La regla vive en `_update`, el único punto
  por donde pasa todo movimiento — `transfer`, `transferFrom`, `_mint` y `_burn`. Ponerla ahí
  y no en `transfer()` es lo que cierra la vía `approve`/`transferFrom`. Si dos alumnos
  pudieran comerciar, un balance dejaría de probar que algo se ganó.
- **El nombre no se puede cambiar.** La clave del alumno se deriva de su nombre, así que otro
  nombre es otra dirección por construcción. Dejar que la etiqueta se despegue de la clave que
  la produjo solo podría confundir al docente.
- **Errores personalizados en vez de strings en `require`.** Más baratos y, sobre todo,
  tipados: la dApp puede distinguir un error de otro sin comparar texto.

## 10. Modelo de seguridad

**Lo que protege de verdad:**

- Solo el `owner` puede acuñar, crear premios y confirmar entregas (`onlyOwner`).
- La política de transferencias está en `_update`, sin puertas laterales.
- La frase del docente tiene 80 bits de entropía y 600.000 iteraciones de PBKDF2 encima.
- El premio se entrega **en persona**, donde el docente ve quién lo retira.

**Lo que NO protege, y hay que decirlo:**

- **El secreto de un alumno es público por diseño.** Su nombre y la clave de la clase los
  conoce todo el curso. Cualquier compañero puede derivar su cuenta. Es aceptable porque no
  hay nada que robar: CCL no vale nada y el premio se entrega en la cara del docente.
- **`register` es abierto y no otorga nada.** Cualquiera puede registrarse con cualquier
  nombre. El nombre es una etiqueta para comodidad del docente, **nunca una credencial**.
- **La interfaz no autoriza nada.** El botón de entrega solo se le muestra al docente, pero
  quien rechaza a un impostor es el `onlyOwner` del contrato. Una pantalla nunca es un
  control de acceso.
- **Nada en la cadena es privado.** Balances, nombres y canjes son legibles por cualquiera con
  acceso a la red.

**El perímetro real es la red.** CCL está pensado para una red privada donde el docente
controla quién puede conectarse. Ahí es donde vive la seguridad, no en la UI.

Y una advertencia sin adornos: **si el docente pierde su frase, la clase se termina.** No hay
reseteo. Nadie puede volver a acuñar ni aprobar nada nunca más.

---

# Parte III — Manos a la obra

## 11. Puesta en marcha

```bash
# 1. Dependencias (raíz = contratos, dapp/ = front end)
npm install
npm --prefix dapp install

# 2. Compilar y correr la suite (56 tests, no necesita nodo)
npm test

# 3. Generar la dirección del docente a partir de su frase
npm run teacher:address -- "diez palabras separadas por espacios"
#    → pegar el resultado en ignition/parameters.local.json

# 4. Arrancar la cadena local — dejar corriendo (puerto 8545)
npm run node

# 5. En otra terminal: desplegar + sincronizar la ABI
npm run deploy:local

# 6. Arrancar el front end — dejar corriendo (puerto 3000)
npm --prefix dapp run dev
```

Después, en el navegador:

1. Entrar a `http://localhost:3000`, tocar **I am the teacher** y pegar la frase.
2. Crear algún premio y copiar el **link de clase** (lleva la clave en el `#`).
3. Abrir ese link en una **ventana de incógnito** — la sesión vive en `localStorage`, así que
   docente y alumno no conviven en el mismo perfil.
4. Escribir nombre y apellido, registrarse, y ya se puede premiar y canjear.

> La cadena local es **en memoria**: al cortar el nodo se pierde todo el estado y hay que
> volver a desplegar.

## 12. Estructura y scripts

```
contracts/CriptoClaseToken.sol   El contrato
test/                            56 tests (token, tienda, registro, paridad de derivación)
ignition/                        Despliegue; el docente es un parámetro requerido
scripts/                         sync-contract, teacher-address, seed-shop, reward
dapp/src/lib/                    identity, passphrase, session, token, hooks
dapp/src/components/             Access, JoinClass, catálogo, historial, formularios
```

| Script | Qué hace |
|---|---|
| `npm test` | Corre la suite completa |
| `npm run node` | Nodo local con gas a precio cero |
| `npm run deploy:local` | Despliega y sincroniza la ABI en la dApp |
| `npm run teacher:address` | Deriva la dirección del docente desde su frase |
| `npm run sync:contract` | Copia ABI + dirección a la dApp |

> `scripts/teacher-address.mjs` duplica las constantes de derivación de
> `dapp/src/lib/identity.ts`. **Si cambia una, tiene que cambiar la otra** — `test/DerivationParity.ts`
> existe para que eso no se rompa en silencio.

## 13. Lo que todavía no está

Huecos conocidos y deliberados, no descuidos.

- **No está desplegado fuera de la máquina local.** El plan es un nodo propio en una VM (no
  serverless: un nodo necesita disco persistente y una sola instancia) con precio de gas cero.
- **El cuestionario en vivo no existe.** Requiere un servidor fuera de la cadena: las
  respuestas correctas no pueden vivir en un lugar público.
- **El tope de emisión no se puede configurar desde la interfaz**, solo al desplegar.
- **No hay recuperación de la frase del docente.** Es una consecuencia del diseño, no un bug.
- **`npm run lint` reporta 2 errores** en `ClassQrCode.tsx` y `session.tsx`: `setState`
  sincrónico dentro de un `useEffect`. Funciona, pero hay que resolverlo.
