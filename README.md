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

**El punto de partida:** en una cadena no hay login. No hay servidor, ni sesión, ni contraseña
verificada contra nada. Lo único que prueba identidad es una firma, y lo único que produce una
firma es una clave privada. Así que la pregunta nunca es "¿esta contraseña es correcta?", sino
**"¿cómo llega esta persona a tener su clave?"**.

Este repositorio responde eso de dos maneras distintas, y la diferencia es deliberada.

### El docente: la clave se *deriva*

```
clave privada = PBKDF2-SHA256( frase, salt, 600.000 iteraciones ) → 32 bytes
```

La frase la genera la app: 10 palabras de una lista de 256, un byte aleatorio por palabra, ⇒
**80 bits de entropía**. No la elige el docente, y ese es el punto. La derivación es pública
(el front end es abierto) y la dirección del dueño está escrita en la cadena, así que un
atacante puede moler frases candidatas *offline*, en su propia máquina, sin nada que lo limite.
Un secreto elegido por una persona pierde esa carrera; uno generado, no.

No hay nada que publicar ni que guardar: la frase sola reproduce la clave en cualquier
dispositivo.

### El alumno: la clave se *genera* y se guarda cifrada

Acá está el concepto que hay que entender antes de mirar una línea de código:

> **PBKDF2 encarece adivinar. NO crea entropía.**

La versión anterior de este proyecto derivaba la clave del alumno de `nombre + "@" + clave de
la clase`. Los dos ingredientes los conocía **todo el curso**, así que cualquier compañero
podía escribir el nombre de otro y ser esa persona. Eso estuvo en el repositorio, y era un
agujero real, no teórico.

La reparación obvia es meter una contraseña en la misma derivación. Y es la reparación
**equivocada**. Una clave derivada de `Boca2024` vale lo que vale `Boca2024`, por más
iteraciones que se le pongan encima: el atacante sigue recorriendo un diccionario, solo que más
despacio. Estirar no es generar.

Entonces la clave se genera **al azar**, con 256 bits de entropía de verdad, y la contraseña
solo custodia la caja donde vive:

```
1. clave privada    ← aleatoria (CSPRNG)
2. clave de cifrado ← PBKDF2-SHA256( contraseña, sal aleatoria, 600.000 iteraciones )
3. blob             ← AES-GCM( clave privada, clave de cifrado, IV aleatorio )
4. el blob se publica en el contrato, indexado por (classId, hash del nombre)
```

Para entrar: nombre y contraseña, se lee el blob de la cadena y se descifra. Como la clave y la
contraseña son cosas separadas, **la contraseña se puede cambiar** re-cifrando la misma clave:
misma dirección, mismo saldo. Una derivación nunca podría hacer eso.

Esto sigue el **patrón** del keystore *Web3 Secret Storage* de Ethereum (el JSON "v3" que
escribe geth), no su formato exacto — no hay nada con qué interoperar. La única desviación
deliberada es el cifrador: v3 usa AES-128-CTR con un MAC de keccak aparte, y acá se usa
**AES-GCM**, que autentica como parte de descifrar. Eso hace que una contraseña incorrecta
falle a los gritos, en vez de devolver 32 bytes de basura que parecerían una clave privada
perfectamente válida de otra cuenta vacía.

> No confundir con **EIP-2335**, que es el keystore para claves BLS de validadores de Eth2.
> Para claves secp256k1 como estas, el documento es *Web3 Secret Storage Definition*.

El **hash del nombre** se calcula fuera de la cadena, porque normalizar (minúsculas, sin
acentos, espacios colapsados) no se puede hacer en Solidity a un costo razonable. Es un índice
para encontrar un keystore, **nunca una credencial**: lo que prueba quién sos es tener la
contraseña. Normalizar sigue siendo tan importante como antes: quien escriba "Pérez" una semana
y "perez" la otra tiene que caer en el mismo asiento, o la app le va a decir que su nombre está
libre y le va a ofrecer una cuenta nueva y vacía, sin ningún error que explique dónde quedaron
sus puntos.

### Y el gas

Estas cuentas nacen con cero ETH y no hay quien las fondee. Dos cosas hacen falta, y la segunda
es la que no es obvia:

1. La red se configura con `initialBaseFeePerGas: 0` — el gas se sigue midiendo (es lo que
   garantiza la terminación), pero **el precio es cero**.
2. **Aun así no alcanza:** viem ofrece por defecto una propina de 1 gwei, y una cuenta vacía no
   puede respaldar una oferta que nunca va a pagar. La transacción falla con *"Sender doesn't
   have enough funds"*. Por eso **toda** escritura pasa `maxFeePerGas: 0n` y
   `maxPriorityFeePerGas: 0n` (`useTokenWrite.ts`). Cualquier código nuevo que escriba tiene
   que hacer lo mismo.

Resultado: el alumno abre un link, escribe su nombre y una contraseña, y ya tiene cuenta. Sin
instalar nada, sin fondos, sin frase que perder.

## 8. El recorrido de una clase

Un solo contrato aloja **muchas clases**. Cada `classId` tiene su propio listado de alumnos, su
propio catálogo, sus propios canjes y **su propio tope de emisión**.

```
Docente   createClass(nombre, tope)               → abre una clase, devuelve classId
Alumno    enroll(classId, hashNombre,             → toma un asiento y publica su
                 nombre, blob)                      clave cifrada
Docente   rewardParticipation(classId, dir, n)    → acuña n CCL   (solo el docente)
Docente   createReward(classId, nombre, costo, stock)
Alumno    redeem(rewardId)                        → quema el costo + registro Pending
Docente   fulfillRedemption(redemptionId)         → confirma que entregó el premio

Alumno    updateKeystore(classId, hashNombre, blobNuevo)   → cambia su contraseña
Docente   releaseSeat(classId, hashNombre)                 → libera un nombre
```

El canje **quema** los tokens en vez de mandárselos al docente. Así un balance sigue
significando "participaciones ganadas y todavía no gastadas", que es información útil, en vez
de acumularse en una cuenta donde no significa nada.

El registro queda **`Pending`** porque el premio cambia de manos en el aula, no en la cadena.
`fulfillRedemption` es la prueba en cadena de que la entrega ocurrió, y cierra el círculo que
`redeem` abrió.

**El tope por clase cuenta distinto que `ERC20Capped`.** El contador `minted` de una clase
**nunca baja**, ni siquiera cuando un canje quema tokens. Entonces `cap` significa
"participaciones que esta clase puede emitir en total", no "las que están dando vueltas ahora".
Es la lectura más estricta y la que espera un docente. `ERC20Capped`, en cambio, compara contra
`totalSupply()`, que sí baja al quemar — su tope se relaja solo. Los dos conviven: el tope del
constructor es el techo de todo el contrato, y los topes por clase van debajo.

**El historial es público para toda la clase**, y es a propósito: `getRedemptions` es una
función pública y los logs `RewardRedeemed` los lee cualquiera con la URL del nodo. Esconder
filas en la interfaz no las haría privadas — solo enseñaría que un libro mayor público es de
alguna manera discreto. No lo es.

## 9. Decisiones de diseño y su porqué

- **`decimals()` devuelve 0.** Media participación no existe. Hace que el estado inválido sea
  irrepresentable en vez de prohibirlo con una validación.
- **Muchas clases en un contrato, no una fábrica de contratos.** Una `Factory` que despliega un
  token por clase daría aislamiento total, pero acá no se está protegiendo dinero: se están
  separando cursos. Un `classId` alcanza, y evita tener que resolver N direcciones en la dApp y
  en `sync-contract.mjs`.
- **El tope global es inmutable.** Un tope que el docente puede subir no es un tope.
- **`redeem` es una sola transacción**, no "transferí y después contanos qué querías". El pago
  y la intención viajan juntos; si no, quedaría el movimiento sin el motivo.
- **`ParticipationRewarded` existe aunque ERC20 ya emita `Transfer`.** Un `Transfer` desde la
  dirección cero dice que se acuñó algo, pero no dice *por qué*. El historial de la clase se
  arma con el evento propio.
- **Los alumnos no pueden transferirse entre sí.** La regla vive en `_update`, el único punto
  por donde pasa todo movimiento — `transfer`, `transferFrom`, `_mint` y `_burn`. Ponerla ahí
  y no en `transfer()` es lo que cierra la vía `approve`/`transferFrom`. Si dos alumnos
  pudieran comerciar, un balance dejaría de probar que algo se ganó.
- **El `blob` del keystore es opaco para el contrato.** Su formato es asunto del front end, y
  mantener al contrato ignorante permite revisar el cifrado sin migrar nada. El blob lleva su
  propio número de versión adentro.
- **Un asiento liberado se marca `active = false`, no se borra.** Los canjes y los premios
  apuntan a esa cuenta, y un listado que se olvida a quién le pagó no explica nada después.
- **Las vistas con `classId` también revientan con `ClassNotFound`.** Un keystore vacío
  significa "ese nombre está libre, tomalo"; devolver eso para una clase que no existe mandaría
  al alumno a elegir contraseña para recién ahí comerse un revert crudo. "No existe la clase" y
  "no existe el nombre" son respuestas distintas y tienen que leerse distinto.
- **Errores personalizados en vez de strings en `require`.** Más baratos y, sobre todo,
  tipados: la dApp puede distinguir un error de otro sin comparar texto.

## 10. Modelo de seguridad

**Lo que protege de verdad:**

- Solo el `owner` puede crear clases, acuñar, crear premios, liberar asientos y confirmar
  entregas (`onlyOwner`).
- La política de transferencias está en `_update`, sin puertas laterales.
- **La clave de cada alumno tiene 256 bits de entropía real.** No se deriva de nada que se
  pueda adivinar; la contraseña solo abre la caja.
- Un alumno puede **rotar su contraseña** sin perder su dirección ni su saldo.
- La frase del docente tiene 80 bits de entropía y 600.000 iteraciones de PBKDF2 encima.
- El premio se entrega **en persona**, donde el docente ve quién lo retira.

**Lo que NO protege, y hay que decirlo:**

- **No hay recuperación de contraseña.** Nadie tiene una copia: ni el docente, ni el contrato.
  Si un alumno la olvida, la cuenta se perdió. La única reparación es `releaseSeat`: el docente
  libera el nombre, el alumno se anota de nuevo con clave y contraseña nuevas, **y el saldo
  viejo queda inalcanzable** — el docente tiene que volver a otorgar los puntos. En un aula eso
  se arregla; con valor real, no se arreglaría.
- **El texto cifrado es público y permanente.** Está en la cadena, así que un atacante lo copia
  y muele contraseñas *offline* en su propio hardware, sin nada que lo bloquee ni lo cuente.
  Las 600.000 iteraciones encarecen cada intento; **una contraseña débil cae igual.** Por eso
  el mínimo de 8 caracteres es un piso, no una garantía.
- **`enroll` es abierto.** Cualquiera puede tomar un asiento con cualquier nombre — anotarse no
  otorga nada, así que lo único que se gana es molestar. `releaseSeat` es la respuesta, y es
  del docente.
- **El hash del nombre no es una credencial.** El contrato no verifica que corresponda al
  nombre que se muestra. Es un índice para encontrar un keystore, nada más.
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

# 2. Compilar y correr la suite (109 tests, no necesita nodo)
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

1. Entrar a `http://localhost:3000`, tocar **Soy docente** y pegar la frase.
2. **Crear una clase** (nombre y tope de emisión). Recién ahí aparece todo lo demás: un
   contrato recién desplegado no tiene ninguna clase, y sin clase no hay nada que hacer.
3. Elegir la clase, cargar algún premio y copiar el **link de la clase** (termina en
   `#0`, `#1`, … según el `classId`).
4. Abrir ese link en una **ventana de incógnito** — la sesión vive en `localStorage`, así que
   docente y alumno no conviven en el mismo perfil.
5. Elegir **Es mi primera vez**, escribir nombre y apellido más una contraseña de al menos 8
   caracteres, y confirmarla. Eso genera la clave, la cifra y la publica en la cadena.
6. Volver a la ventana del docente: el alumno ya aparece en el listado y se le puede premiar.

Para volver a entrar después, el alumno usa **Ya tengo cuenta** con el mismo nombre y la misma
contraseña, desde el dispositivo que sea. El keystore está en la cadena, no en el navegador.

> La cadena local es **en memoria**: al cortar el nodo se pierde todo el estado y hay que
> volver a desplegar — y a crear las clases de nuevo.

Si preferís armar el estado desde la terminal en vez de la interfaz:

```bash
npm run class:create -- "3ro B - Matematica" 500   # imprime el classId y el link
npm run seed:shop -- 0                             # tres premios de ejemplo en la clase 0
npm run reward -- 0 0xDireccionDelAlumno 5         # premiar (el alumno ya tiene que estar anotado)
```

## 12. Estructura y scripts

```
contracts/CriptoClaseToken.sol   El contrato
test/                            109 tests
  CriptoClaseToken.ts              token, tope global, política de transferencias, propiedad
  Classes.ts                       ciclo de vida de una clase y tope por clase
  Enrollment.ts                    asientos, keystores, liberar un nombre
  RewardShop.ts                    catálogo y canjes, por clase
  Keystore.ts                      el cifrado AES-GCM, fuera del navegador
  StudentLifecycle.ts              cripto real + cadena real, de punta a punta
  DerivationParity.ts              el script de deploy y la app derivan el mismo docente
ignition/                        Despliegue; el docente es un parámetro requerido
scripts/                         _chain, sync-contract, teacher-address, create-class,
                                 seed-shop, reward
dapp/src/lib/                    identity, keystore, passphrase, session, token, hooks
dapp/src/components/             AccessScreen, JoinClass, ChangePasswordForm, TeacherClasses,
                                 Roster, ClassQrCode, catálogo, historial, formularios
```

| Script | Qué hace |
|---|---|
| `npm test` | Corre la suite completa |
| `npm run node` | Nodo local con gas a precio cero |
| `npm run deploy:local` | Despliega y sincroniza la ABI en la dApp |
| `npm run teacher:address` | Deriva la dirección del docente desde su frase |
| `npm run class:create` | Abre una clase desde la terminal |
| `npm run seed:shop` | Carga premios de ejemplo en una clase |
| `npm run reward` | Premia a un alumno ya anotado |
| `npm run sync:contract` | Copia ABI + dirección a la dApp |

> `scripts/teacher-address.mjs` duplica las constantes de derivación de
> `dapp/src/lib/identity.ts`. **Si cambia una, tiene que cambiar la otra** —
> `test/DerivationParity.ts` existe para que eso no se rompa en silencio. Si se
> desincronizan, el contrato queda desplegado a nombre de una dirección que nadie puede
> firmar, y no hay vuelta atrás.

> Los tests de la raíz importan dos módulos de la dApp (`identity.ts` y `keystore.ts`) usando
> el mismo alias `@/` que usa el front end. Por eso `tsconfig.json` de la raíz declara
> `paths`. Es a propósito: esa criptografía no corre en la cadena y no falla a los gritos, así
> que se testea igual que el contrato.

## 13. Lo que todavía no está

Huecos conocidos y deliberados, no descuidos.

- **No está desplegado fuera de la máquina local.** El plan es un nodo propio en una VM (no
  serverless: un nodo necesita disco persistente y una sola instancia) con precio de gas cero.
- **El cuestionario en vivo no existe.** Requiere un servidor fuera de la cadena: las
  respuestas correctas no pueden vivir en un lugar público.
- **El tope global de emisión no se puede configurar desde la interfaz**, solo al desplegar.
  El tope **por clase** sí se elige al crear cada clase.
- **No hay recuperación de la frase del docente.** Es una consecuencia del diseño, no un bug.
- **No hay recuperación de la contraseña de un alumno.** Solo `releaseSeat`, que libera el
  nombre y deja el saldo viejo inalcanzable. También es consecuencia del diseño.
- **El link de la clase ya no es un secreto, y no pretende serlo.** Con la contraseña puesta,
  el `classId` no protege nada: cualquiera puede probar `#0`, `#1`, `#2` y anotarse en una
  clase ajena. Anotarse no otorga nada, y el docente tiene `setClassOpen` para cerrar la
  inscripción una vez empezado el curso, más `releaseSeat` para echar a un colado. Aun así, es
  un hueco: no hay nada que impida el ruido, solo que sea inútil.
- **Un alumno en dos clases tiene dos cuentas y dos contraseñas.** Los saldos quedan separados,
  que es lo que se quería, pero nadie le avisa que son cuentas distintas.
- **El listado se lee entero en cada refresco.** `getStudents`, `getRewards` y
  `getRedemptions` devuelven todo en una sola llamada, lo cual está bien para un aula y no
  escalaría a una facultad.
