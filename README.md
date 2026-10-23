# CriptoClase (CCL)

Token educativo de recompensa por participación, con una tienda de premios en cadena.

El docente crea una clase (un contrato propio, con su token CCL) y acuña CCL a las billeteras de
sus alumnos. Los alumnos pagan con esos tokens los pedidos de premios que el docente publica en
su catálogo. Cada premio y cada pedido quedan registrados en la cadena, de modo que el historial
de la clase es auditable y nadie puede reescribirlo en silencio.

**Un CCL significa exactamente una participación validada por el docente.** Esa frase es todo
el modelo de dominio, y casi cada decisión de este repositorio existe para mantenerla
verdadera.

CCL no tiene valor económico y no está pensado para comerciarse. Está diseñado para correr en
una red privada, nunca en una pública.

> **Nota sobre el idioma:** este documento está en español porque es material de estudio, y
> **los textos de la interfaz también**, porque los leen alumnos de secundaria. El código, los
> comentarios, los identificadores y la NatSpec están en inglés, y así deben permanecer:
> mezclar idiomas dentro del código es peor que cualquiera de los dos por separado.

---

## Índice

**Parte I — La teoría, en corto**
1. [Qué es un contrato inteligente](#1-qué-es-un-contrato-inteligente)
2. [Cuentas, transacciones y gas](#2-cuentas-transacciones-y-gas)
3. [Qué es realmente un token ERC20](#3-qué-es-realmente-un-token-erc20)
4. [La ABI: cómo se le habla al contrato](#4-la-abi-cómo-se-le-habla-al-contrato)
5. [Cómo llega la web app a la cadena](#5-cómo-llega-la-web-app-a-la-cadena)

**Parte II — Cómo funciona esta aplicación**
6. [Las capas](#6-las-capas)
7. [Identidad con billetera](#7-identidad-con-billetera)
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

- **Leer** (`balanceOf`, `getRewards`) se resuelve en un solo nodo, no se propaga, no cuesta
  nada y es instantáneo. No hay firma.
- **Escribir** (`mint`, `createOrder`) es una transacción: hay que firmarla con la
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

El contrato desplegado es bytecode. No sabe qué es `deliverOrder`. Entonces, ¿cómo se lo llama?

Cuando mandás una transacción, el campo `data` lleva bytes armados así:

1. **Selector (4 bytes):** los primeros 4 bytes del `keccak256` de la firma de la función,
   por ejemplo `"deliverOrder(uint256)"`, cuyo selector es `0xddff5e7d`. El contrato compara ese selector contra los suyos y salta
   al código correspondiente.
2. **Argumentos:** cada uno codificado en bloques de 32 bytes.

La **ABI** es el archivo JSON que describe ese mapa: qué funciones hay, qué tipos reciben, qué
devuelven, qué eventos y qué errores emiten. Es lo único que le permite a la web app traducir
`deliverOrder(3)` a bytes, y traducir los bytes de vuelta a datos legibles.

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

Las lecturas viajan por un proxy del servidor (`/rpc`). Las escrituras las firma y las envía la
billetera del usuario (MetaMask, por EIP-1193). Ver §7.

---

---

# Parte II — Cómo funciona esta aplicación

## 6. Las capas

| Capa | Dónde | Qué hace |
|---|---|---|
| **1. Contratos** | `contracts/ClassFactory.sol`, `contracts/ClassToken.sol` | Las reglas. La única fuente de verdad. |
| **2. Herramientas** | `hardhat.config.ts`, `ignition/`, `test/` | Compila, testea y despliega. |
| **3. Puente** | `scripts/sync-contract.mjs` | Copia ABI + dirección a la dApp. |
| **4. dApp** | `dapp/` (Next.js + wagmi) | La consola que usa el docente (`/classroom`). |

`ClassFactory` se despliega una vez por cadena. Abrir una clase exige un **código de invitación**
válido (solo su hash está en la cadena) y crea un `ClassToken` nuevo: un ERC20 con `decimals` en
0, **dueño inmutable** (el docente que lo creó), tope de emisión propio, listado de alumnos,
catálogo de premios y pedidos de pago. El admin de la fábrica (`Ownable2Step`, con la renuncia
deshabilitada) solo maneja los códigos y el máximo de clases por docente: **no tiene ningún poder
sobre una clase**.

## 7. Identidad con billetera

Las cuentas son billeteras comunes: el docente se conecta con **MetaMask** y la cuenta conectada
es su identidad. No hay contraseña, sesión ni cifrado propio de la app. Los alumnos **no
necesitan** abrir la consola: se les acuña CCL a su billetera, importan el token (hay una hoja
imprimible con la red y la dirección del token) y pagan escaneando el QR de un pedido o
enviando el monto exacto a la dirección del pedido.

- Las lecturas del navegador pasan por el proxy `/rpc`; las escrituras las firma y las envía
  MetaMask a su propio RPC.
- La red es configurable por entorno (`NEXT_PUBLIC_CHAIN_ID`, ver §11). Si la billetera está en
  otra red, la consola ofrece cambiarla.
- Las acciones de dueño solo se muestran si `owner()` coincide con la cuenta conectada. Es una
  comodidad de la interfaz: quien impone la regla es el modificador `onlyOwner` del contrato.
- **Gas:** la cadena local de Besu corre con gas en cero, así que nadie necesita comprar ETH.
  `npm run fund` envía saldo nativo a una dirección si alguna billetera se niega a enviar con
  gas cero.

## 8. El recorrido de una clase

```
Admin     setInviteCode(hash, usos)             → habilita un código de invitación
Docente   createClass(código, nombre, símbolo,  → crea el ClassToken; queda como su dueño
                      topeEmisión)
Docente   mint(alumno, n)                       → acuña n CCL a una billetera (respeta el tope)
Docente   setStudent(etiqueta, billetera)       → vincula o desvincula a un alumno del listado
Docente   createReward(nombre, precio, stock)   → publica un premio
Docente   createOrder(premio, etiqueta, nota,   → abre un pedido con su propia dirección y
                      ttl, idsVencidos)           reserva stock; la consola muestra el QR
Alumno    transfer(direcciónDelPedido, precio)  → paga: el token queda en custodia en la clase
Docente   deliverOrder(pedido)                  → quema el pago (entregó el premio)
Docente   rejectOrder(pedido)                   → libera el stock; si estaba pagado, reembolsa
Cualquiera expireOrders(ids) / refundStale(id)  → libera reservas vencidas / reembolsa un pago
                                                  que el docente nunca resolvió
```

- **El pago es una transferencia común.** Cada pedido tiene una dirección derivada sin clave. El
  contrato intercepta en `_update` las transferencias a esa dirección: exige el monto exacto,
  que el pedido esté esperando y no vencido, y mueve los tokens a custodia (`paidTotal`). Si el
  pagador no es la billetera vinculada a la etiqueta del pedido, el pedido queda marcado con una
  advertencia y el docente decide.
- **Entregar quema** los tokens en vez de mandárselos al docente, así un balance sigue
  significando "participaciones ganadas y todavía no gastadas".
- **El tope es de circulante:** acuñar exige `monto <= tope - totalSupply()`. Quemar libera
  capacidad. El docente puede subir o bajar el tope, nunca por debajo del suministro actual.
- **Vencimientos:** los pedidos tienen un TTL (por defecto 15 min). El stock reservado se libera
  de forma explícita (al crear un pedido, con `expireOrders` o al rechazar); la consola calcula
  el stock efectivo con la hora del bloque.
- **Reembolso por abandono:** si un pago queda sin resolver, cualquiera puede devolverlo al
  pagador pasada la ventana de reembolso (30 a 180 días, fijada por pago). Conviene ampliarla
  antes de vacaciones largas.
- **Panel del docente:** la consola muestra lo creado (acumulado), lo quemado, el circulante
  (suministro menos depósito) y lo que está en depósito, con la conciliación
  `creadas = circulante + en depósito + quemadas`. Si el total en depósito (`paidTotal`) no
  coincide con `balanceOf(clase)`, aparece una alerta visible.
- **Hoja para alumnos:** una vista imprimible con la red (nombre, RPC, chainId, símbolo) y el QR
  de la dirección del token (0 decimales), más notas para el docente sobre la ventana de reembolso.
- **El historial es público**, a propósito: los eventos los lee cualquiera con acceso a la red.

## 9. Decisiones de diseño y su porqué

- **`decimals()` devuelve 0.** Media participación no existe. Hace que el estado inválido sea
  irrepresentable en vez de prohibirlo con una validación.
- **Un contrato por clase, creado por una fábrica.** El dueño inmutable (sin transferencia ni
  renuncia) y el estado aislado hacen que el docente de una clase no pueda tocar otra, y el admin
  no pueda tocar ninguna.
- **Dirección de pedido derivada, sin clave.** Pagar es una transferencia ERC20 normal desde
  cualquier billetera; no hace falta una dApp del lado del alumno ni una aprobación previa.
- **Dos saltos al custodiar.** El log de `Transfer` del alumno muestra la dirección que escribió,
  y recién después los tokens pasan a la clase.
- **La cadena valida, no busca.** Los ids vencidos los encuentra la dApp fuera de la cadena y
  los pasa a `createOrder`; el contrato solo verifica cada uno.
- **El tiempo es el del bloque**, nunca el reloj del navegador, para toda decisión.
- **Errores personalizados en vez de strings en `require`.** Más baratos y tipados: la dApp
  distingue un error de otro sin comparar texto.
- **Cancun fijado en el compilador**, igual que la génesis de Besu.

## 10. Modelo de seguridad

**Lo que protege de verdad:**

- **Cada clase tiene un solo dueño**, fijado al crearla. Solo esa dirección puede acuñar,
  cambiar el tope, administrar el listado y el catálogo, y entregar o rechazar pedidos.
- Abrir una clase exige un **código de invitación** con usos limitados y un máximo de clases por
  docente.
- Las transferencias a la dirección de un pedido o al propio contrato están controladas en
  `_update`, sin puertas laterales; los reembolsos y la quema pasan por `super._update`.
- El stock reservado siempre coincide con los pedidos en espera o pagados (invariante testeado).

**Lo que NO protege, y hay que decirlo:**

- **Quien pierde la billetera del docente pierde la clase.** El dueño es inmutable.
- **El código de invitación queda visible en la transacción una vez usado.** Los usos limitados
  y el máximo por docente acotan el daño.
- **Las direcciones de pedidos son predecibles:** tokens enviados a la dirección de un pedido que
  todavía no existe no se pueden recuperar. Hay que pagar solo lo que muestra la consola.
- **Cualquiera puede pagar cualquier pedido.** La advertencia de pagador distinto y el rechazo
  con reembolso cubren ese caso.
- **La interfaz no autoriza nada.** Una pantalla nunca es un control de acceso.
- **Nada en la cadena es privado.** Balances, etiquetas y pedidos son legibles por cualquiera con
  acceso a la red.

**El perímetro real es la red.** CCL está pensado para una red privada donde el docente
controla quién puede conectarse.

---

# Parte III — Manos a la obra

## 11. Puesta en marcha

```bash
# 1. Dependencias (raíz = contratos, dapp/ = front end)
npm install
npm --prefix dapp install

# 2. Compilar y correr la suite (207 tests, no necesita nodo)
npm test

# 3. Arrancar la cadena local — dejar corriendo (puerto 8545)
npm run node

# 4. En otra terminal: desplegar la fábrica + sincronizar la ABI
#    El deploy habilita el código de invitación de arranque (ver parameters.classroom.local.json)
npm run deploy:local

# 5. Arrancar el front end — dejar corriendo (puerto 3000)
npm --prefix dapp run dev
```

Con Hardhat hay que arrancar el front end con `NEXT_PUBLIC_CHAIN_ID=31337` (ver más abajo).

El navegador **no habla directo con el nodo** para leer: las lecturas pasan por `/rpc`, un proxy
del servidor de Next que solo reenvía una lista corta de métodos de lectura y rechaza los métodos
de desarrollo de Hardhat (`hardhat_*`, `evm_*`, `debug_*`…). Por defecto reenvía a
`http://127.0.0.1:8545`; si el nodo está en otro lado, arrancá el front end con la variable
`RPC_UPSTREAM_URL` (solo del lado del servidor).

El código de invitación por defecto es **`colegio-2026`** (su hash está en
`ignition/parameters.classroom.local.json`; cambialo por el que quieras y volvé a desplegar).

Después, en el navegador:

1. Entrar a `http://localhost:3000` (redirige a `/classroom`) y conectar MetaMask.
2. Crear una clase con el código del colegio, un nombre, un símbolo y el tope de emisión.
3. Cargar el listado de alumnos, acuñar CCL y publicar premios.
4. Crear un pedido: la consola muestra el QR. Pagarlo desde otra cuenta de MetaMask y entregarlo.

> La cadena local de Hardhat es **en memoria**: al cortar el nodo se pierde todo el estado y hay
> que volver a desplegar y a crear las clases de nuevo.

Si preferís armar el estado desde la terminal en vez de la interfaz:

```bash
node scripts/classroom-create-class.mjs "3ro B" CCL 500   # crea una clase (CLASSROOM_CHAIN=besu para Besu)
node scripts/classroom-seed-shop.mjs 0xDireccionDeLaClase # tres premios de ejemplo
npm run fund -- 0xDireccion                                # saldo nativo, solo si hace falta
```

### Nodo local con Besu (cadena persistente, sin gas)

`npm run node` usa el nodo en memoria de Hardhat: al reiniciarlo se pierde todo. Para una cadena
que conserve su estado hay una alternativa con Hyperledger Besu (QBFT con un solo validador,
chainId **482026**, gas en cero). Hardhat sigue compilando, probando y desplegando; Besu solo
reemplaza al nodo.

1. **Herramientas portables** (sin permisos de administrador, nada se instala en el sistema).
   Descargar y extraer en `.tools/` (carpeta ignorada por git):
   - Temurin JDK 25 (zip; Besu 26.x exige Java 25) en `.tools/jdk/`
   - Besu (zip, última versión estable de https://github.com/besu-eth/besu/releases) en `.tools/besu/`
   - Los archivos descargados van en `.tools/downloads/`; comprobar su SHA-256 contra el archivo
     `.sha256` que publica el release.
2. **Claves.** Las claves del administrador, del docente de prueba y del validador se generan
   localmente en `besu/.keys/` (ignorada por git, nunca se sube). La clave del administrador
   queda en `besu/.keys/.env` como `BESU_DEPLOYER_KEY`. Las direcciones públicas están en
   `besu/.keys/addresses.json`; la del administrador también figura en
   `ignition/parameters.classroom.besu.json`.
3. **Arrancar el nodo** (dejar corriendo, puerto 8545):
   ```bash
   npm run node:besu            # agregar -- --reset para borrar la cadena y empezar de cero
   ```
   Los datos persisten en `besu/data/`.
4. **Desplegar** en otra terminal: `npm run deploy:besu` (usa la red `besu` de
   `hardhat.config.ts` y sincroniza la ABI para el chainId 482026).
5. **Front end:** `RPC_UPSTREAM_URL` no hace falta (el valor por defecto ya es
   `http://127.0.0.1:8545`).

Notas: la génesis (`besu/genesis.json`) prefinancia con saldo sin valor al administrador y a un
docente de prueba por si alguna billetera se niega a enviar con gas cero. No uses el puerto 8545
con Hardhat y Besu a la vez. La clave pública de la cuenta #0 de Hardhat **no** se usa en Besu.

### Consola docente (`/classroom`)

La ruta `/classroom` es la consola docente (la raíz `/` redirige ahí). Se conecta con MetaMask (sin contraseña ni sesión).
La red se configura con variables de entorno (ver `dapp/.env.example`; se copian a `dapp/.env.local`):

| Variable | Por defecto | Uso |
|---|---|---|
| `NEXT_PUBLIC_CHAIN_ID` | `482026` | Besu. Usar `31337` con el nodo de Hardhat. |
| `NEXT_PUBLIC_CHAIN_NAME` | `CCL Besu` | Nombre de la red en la consola y en MetaMask. |
| `NEXT_PUBLIC_WALLET_RPC_URL` | `http://127.0.0.1:8545` | RPC que MetaMask usa al agregar la red. |

Las lecturas del navegador siguen pasando por el proxy `/rpc`; solo la billetera habla directo con
el nodo. Valores para agregar la red a mano en MetaMask: URL de RPC `http://127.0.0.1:8545`, ID de
cadena `482026`, símbolo `ETH`. Si la consola detecta otra red, el botón «Cambiar de red» la
agrega con esos valores.

Datos de pedidos (`dapp/src/classroom/lib/orderCache.ts`): los pedidos terminales (entregado,
rechazado, reembolsado, vencido) nunca cambian. La consola guarda un caché de ellos por (red, clase)
y una marca de agua: el menor id tal que todos los pedidos anteriores son terminales. Cada consulta
lee solo la cola, desde la marca de agua hasta `orderCount()`, en páginas de 50 (el tope del
contrato en `getOrders`), la une con el caché y avanza la marca sobre el prefijo terminal contiguo.
Nunca se recorre todo el historial en cada consulta; el arranque en frío lee desde 0 una sola vez.

En Hardhat con automine el tiempo de bloque solo avanza cuando se mina una transacción, así que localmente los vencimientos se ven con retraso; en Besu (bloques de 2 s) no ocurre.


## 12. Estructura y scripts

```
contracts/ClassFactory.sol       La fábrica: códigos de invitación y registro de clases
contracts/ClassToken.sol         La clase: ERC20, listado, catálogo, pedidos, custodia
test/                            207 tests
  ClassToken.ts, Roster.ts         token, tope, ventana de reembolso, listado de alumnos
  ClassFactory.ts                  códigos, máximo por docente, registro, admin
  RewardCatalog.ts                 catálogo, reservas, vencimientos
  PaymentOrders.ts                 pedidos, dirección de pago, expireOrders
  PaymentSettlement.ts             pago, custodia, entregar, rechazar, reembolsar, contabilidad
  BytecodeSize.ts                  los contratos entran en el límite de tamaño
  ClassroomDeploy.ts               el módulo de despliegue y sus parámetros
  RpcAllowlist.ts                  la lista de métodos del proxy /rpc
ignition/                        Despliegue; el admin y el hash del código son parámetros
scripts/                         sync-contract, deploy-besu, fund, classroom-*
dapp/src/classroom/              la consola docente (components, hooks, lib)
dapp/src/app/                    rutas: /classroom, /rpc (y / que redirige)
```

| Script | Qué hace |
|---|---|
| `npm test` | Corre la suite completa |
| `npm run node` | Nodo local de Hardhat con gas a precio cero |
| `npm run deploy:local` | Despliega la fábrica, habilita el código de arranque y sincroniza la ABI |
| `npm run node:besu` | Nodo local de Besu (chainId 482026) |
| `npm run deploy:besu` | Despliega en Besu y sincroniza la ABI |
| `npm run fund` | Envía saldo nativo a una dirección |
| `npm run sync:contract` | Copia ABI + dirección a la dApp (`--chain-id <id>`) |

## 13. Lo que todavía no está

Huecos conocidos y deliberados, no descuidos.

- **No está desplegado fuera de la máquina local.** El plan es un nodo propio en una VM (no
  serverless: un nodo necesita disco persistente y una sola instancia) con precio de gas cero.
- **Faltan las pruebas manuales con MetaMask real:** importar un token con 0 decimales, escanear
  el QR EIP-681 desde el celular y el recorrido completo de punta a punta en Besu.
- **No hay corredor de pruebas para la dApp.** La lógica pura (`orderCache.ts`, `releasing.ts`)
  es fácil de testear y se verifica hoy con `tsc`, lint y pruebas manuales.
- **El celular necesita llegar al nodo.** Que MetaMask móvil alcance un nodo en la red local
  (IP de la LAN, quizá HTTPS) queda para el cambio de despliegue.
- **El listado se pagina, pero se lee entero en cada arranque en frío.** Está bien para un aula
  y no escalaría a una facultad.
