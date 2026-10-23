# CriptoClase (CCL)

Token educativo de recompensa por participación, con una tienda de premios en cadena.

El docente premia la participación transfiriendo CCL de su saldo a la cuenta de un alumno. Los alumnos gastan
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
**es inmutable**. El `owner` es el **admin** (quien habilita los códigos de invitación), no un
docente: la docencia es por clase. La transferencia del rol admin es en dos pasos —  el
entrante tiene que aceptar— así una dirección mal tipeada no deja el sistema huérfano.

## 7. Identidad sin billetera

Esta es la decisión que define el proyecto.

**El problema:** un alumno de secundaria no va a instalar MetaMask, ni guardar una frase de 12
palabras, ni comprar ETH para pagar gas. Si el primer paso es "instalá una extensión", no hay
proyecto.

**El punto de partida:** en una cadena no hay login. No hay servidor, ni sesión, ni contraseña
verificada contra nada. Lo único que prueba identidad es una firma, y lo único que produce una
firma es una clave privada. Así que la pregunta nunca es "¿esta contraseña es correcta?", sino
**"¿cómo llega esta persona a tener su clave?"**.

Este repositorio responde eso con **una sola mecánica** — la clave se genera al azar y se
guarda cifrada bajo una contraseña (ver abajo) — para el alumno y para el docente por igual.
Lo que cambia es cómo cada uno abre la puerta.

### El docente: contraseña + código de invitación

Antes el docente era distinto: su clave se *derivaba* de una frase de diez palabras que la app
generaba, con 600.000 iteraciones de PBKDF2 encima. No era capricho. El docente era el `owner`
único del contrato y podía acuñar **sin techo**; si esa clave se rompía, el sistema entero
moría. Una frase de 80 bits era lo único que ganaba esa carrera offline.

Eso ya no hace falta, y el motivo es de diseño, no de criptografía: **la docencia ahora es por
clase**. No hay un dueño global de la docencia; cada clase tiene su docente (`_teacherOf[classId]`),
y una clave robada solo toca las clases de ese docente: gasta de un único saldo, compartido entre
todas ellas, y con `fundClass` puede acuñar sin límite por clase, hasta el tope global de
emisión. Ese tope global es lo que acota el daño — y un daño acotado se banca una contraseña, que
además el docente **puede cambiar**, cosa que con la frase no podía.

Entonces el docente usa el mismo llavero cifrado que el alumno: nombre + contraseña. Lo único
propio es cómo *nace* una clase. Cualquiera no puede abrir una: hace falta un **código de
invitación** que administra el `owner` del contrato (el "admin" — vos). El admin habilita el
hash del código (`setClassCode`); el docente lo escribe una vez, el contrato lo verifica contra
el hash y, si coincide, lo deja abrir su clase y lo registra como su docente. El código es
**reutilizable**: uno solo, pegado en la sala de profesores, sirve para todos. Es un filtro
contra un alumno curioso, no un cerrojo criptográfico — quien sabe el código puede abrir clases,
por eso el verdadero límite del sistema es el tope global de emisión, no el código.

> **En una cadena no hay "endpoint secreto".** Todo argumento de una transacción es público para
> siempre, el código incluido. Por eso lo único que se guarda on-chain es su `keccak256`, y lo que
> lo hace útil no es que esté oculto sino que autoriza una acción acotada — abrir una clase —
> y no el sistema entero.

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
propio catálogo, sus propios canjes y **su propio registro de lo emitido**.

```
Admin     setClassCode(hashCodigo, habilitado)    → habilita/deshabilita un código (solo admin)
Docente   createClass(nombre, asignacion, codigo, → abre una clase con el código, queda
                 hashNombreClase,                    como su docente; registra su llavero.
                 hashNombreDocente, nombre, blob)    hashNombreClase debe ser único: es lo
                                                     que deja que el link lleve el nombre
Alumno    classByNameHash(hashNombreClase)         → resuelve un nombre de clase a su id
Alumno    enroll(classId, hashNombre,             → toma un asiento y publica su
                 nombre, blob)                      clave cifrada
Docente   rewardParticipation(classId, dir, n)    → transfiere n CCL del saldo del docente   (solo el docente de la clase)
Docente   createReward(classId, nombre, costo, stock)
Alumno    redeem(rewardId)                        → quema el costo + registro Pending
Docente   fulfillRedemption(redemptionId)         → confirma que entregó el premio

Alumno    updateKeystore(classId, hashNombre, blobNuevo)   → cambia su contraseña
Docente   updateTeacherKeystore(hashNombre, blobNuevo)     → cambia su contraseña
Docente   releaseSeat(classId, hashNombre)                 → libera un nombre
```

El canje **quema** los tokens en vez de mandárselos al docente. Así un balance sigue
significando "participaciones ganadas y todavía no gastadas", que es información útil, en vez
de acumularse en una cuenta donde no significa nada.

El registro queda **`Pending`** porque el premio cambia de manos en el aula, no en la cadena.
`fulfillRedemption` es la prueba en cadena de que la entrega ocurrió, y cierra el círculo que
`redeem` abrió.

**`issued` es un registro, no un límite.** El campo `issued` de una clase suma todo lo que se
acuñó en ella (la asignación inicial más cada `fundClass`) y **nunca baja**, ni siquiera cuando
un canje quema tokens. Pero nada se compara contra él: el contrato no impone un tope por clase,
y `fundClass(classId, monto)` acuña cualquier monto al docente de esa clase. `ERC20Capped`, en
cambio, compara contra `totalSupply()`, que sí baja al quemar. El único límite real es el tope
del constructor, el techo de todo el contrato.

**El historial es público para toda la clase**, y es a propósito: `getRedemptions` es una
función pública y los logs `RewardRedeemed` los lee cualquiera con la URL del nodo. Esconder
filas en la interfaz no las haría privadas — solo enseñaría que un libro mayor público es de
alguna manera discreto. No lo es.

### Tarjetas con QR

Además de premiar a mano, el docente puede repartir **tarjetas con un código QR**. Cada
tarjeta vale **1 CCL**, sale del saldo del docente (no se acuña nada) y paga **una sola vez por
activación**.

```
Docente   registerVouchers(classId, tarjetas, blobs)   → registra N tarjetas de una vez (hasta 50 en la dApp)
Docente   setVoucherActive(tarjeta, activa)             → la enciende o apaga; cada encendido sube la "ronda"
Alumno    claimVoucher(tarjeta, firma)                  → cobra 1 CCL; la tarjeta se apaga en la misma transacción
```

**Cómo la usa el docente.** En su clase, el panel "Tarjetas con QR" genera las tarjetas, las
registra en una transacción y las imprime (cada una con su número y el nombre de la clase).
Nacen **apagadas**: se activan una por una, justo antes de repartirlas, y quedan encendidas
hasta que alguien la cobra o el docente la apaga. La lista muestra cada tarjeta, si está
activa y su ronda, y debajo aparece el historial "Tarjeta N → Nombre, hora" de los cobros.
Como la clave de cada tarjeta se guarda **cifrada en la cadena**, se pueden reimprimir todas
desde cualquier computadora iniciando sesión como docente.

**Cómo la cobra el alumno.** Escanea el QR, que abre `/claim#v1.<clave>`. Si no tiene sesión,
ingresa (o se anota) ahí mismo, sin salir de la página, y después toca **"Cobrar 1 CCL"**. La
dApp firma el cobro con la clave de la tarjeta (EIP-712: tarjeta, alumno, ronda y clase) y envía
`claimVoucher`. Antes de cobrar le avisa, en lenguaje claro, si la tarjeta no existe, está
apagada, es de otra clase, si entró como docente o si el docente se quedó sin saldo. Si recarga
la página, hay que escanear de nuevo.

**La clave viaja en el fragmento (`#`), nunca en la ruta ni en la consulta**, así que el
navegador no la manda a ningún servidor. La página la lee una vez a memoria, la borra de la barra
de direcciones con `history.replaceState` y no la guarda en ningún almacenamiento. Las claves de
las tarjetas se cifran con AES-GCM usando una clave derivada por HKDF-SHA256 de la clave privada
del docente (sin contraseña extra: esa clave ya tiene 256 bits y ya controla los fondos).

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

- **Cada clase tiene un solo docente** (`_teacherOf[classId]`): solo esa dirección puede premiar,
  sumar fondos con `fundClass`, crear premios, liberar asientos y confirmar entregas en su clase (`onlyClassTeacher`). El
  `owner` es el admin y su único poder es habilitar códigos de invitación (`setClassCode`).
- Abrir una clase exige un **código de invitación** válido; el poder de un docente queda
  acotado al tope global de emisión (no hay tope por clase: `fundClass` acuña cualquier monto al
  docente, que gasta de un solo saldo compartido entre todas sus clases).
- La política de transferencias está en `_update`, sin puertas laterales.
- **La clave de cada cuenta —alumno o docente— tiene 256 bits de entropía real.** No se deriva
  de nada que se pueda adivinar; la contraseña solo abre la caja.
- Alumno **y docente** pueden **rotar su contraseña** sin perder su dirección ni su saldo.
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
- **El código de invitación es reutilizable, así que es un filtro liviano, no un cerrojo.**
  Quien lo aprenda —un alumno que lo ve en la cartelera— también puede abrir clases. Lo que
  contiene el daño no es el código sino el tope global de emisión.
- **El hash del nombre no es una credencial.** El contrato no verifica que corresponda al
  nombre que se muestra. Es un índice para encontrar un keystore, nada más.
- **La interfaz no autoriza nada.** El botón de entrega solo se le muestra al docente, pero
  quien rechaza a un impostor es el `onlyClassTeacher` del contrato. Una pantalla nunca es un
  control de acceso.
- **Una tarjeta fotografiada puede cobrarla otro.** Quien tenga una foto de una tarjeta
  **activa** tiene la clave y puede firmar por sí mismo: gana el primer alumno **anotado en esa
  clase** cuya transacción entre. La firma incluye al alumno que la envía, lo que solo impide
  copiar un cobro ya firmado desde la red; no impide el cobro de quien tiene la foto.
- **Una tarjeta activa que se olvida la puede cobrar cualquier alumno anotado.** Las tarjetas no
  vencen. Hasta que el docente la apague, vale 1 CCL para cualquiera de la clase.
- **El saldo del docente es uno solo para todas sus clases.** Las tarjetas de cualquier clase
  pagan del mismo fondo; si llega a 0, los cobros fallan (la dApp lo avisa). Una clave de docente
  robada puede gastar ese saldo completo, no solo el de una clase.
- **Nada en la cadena es privado.** Balances, nombres y canjes son legibles por cualquiera con
  acceso a la red.

**El perímetro real es la red.** CCL está pensado para una red privada donde el docente
controla quién puede conectarse. Ahí es donde vive la seguridad, no en la UI.

Y una advertencia sin adornos: **si el docente olvida su contraseña, pierde el acceso a
administrar sus clases.** Nadie puede leerla ni resetearla — ni el admin, ni el contrato. Las
clases quedan en pie pero sin quien las conduzca.

---

# Parte III — Manos a la obra

## 11. Puesta en marcha

```bash
# 1. Dependencias (raíz = contratos, dapp/ = front end)
npm install
npm --prefix dapp install

# 2. Compilar y correr la suite (195 tests, no necesita nodo)
npm test

# 3. Arrancar la cadena local — dejar corriendo (puerto 8545)
npm run node

# 4. En otra terminal: desplegar + sincronizar la ABI
#    El deploy habilita el código de invitación de arranque (ver parameters.local.json)
npm run deploy:local

# 5. Arrancar el front end — dejar corriendo (puerto 3000)
npm --prefix dapp run dev
```

El navegador **no habla directo con el nodo**: todas las llamadas pasan por `/rpc`, un proxy del
servidor de Next que solo reenvía una lista corta de métodos de lectura y de envío de
transacciones ya firmadas, y rechaza los métodos de desarrollo de Hardhat (`hardhat_*`, `evm_*`,
`debug_*`…). Por eso la web funciona desde otro equipo de la red sin exponer el nodo. Por defecto
reenvía a `http://127.0.0.1:8545`; si el nodo está en otro lado, arrancá el front end con la
variable `RPC_UPSTREAM_URL` (solo del lado del servidor).

El código de invitación por defecto es **`colegio-2026`** (su hash está en
`ignition/parameters.local.json`; cambialo por el que quieras y volvé a desplegar).

Después, en el navegador:

1. Entrar a `http://localhost:3000`, tocar **Soy el/la docente** y **Crear una clase nueva**.
2. Escribir el **código del colegio**, tu nombre y una contraseña, más el nombre y la asignación
   inicial de la clase. Eso genera tu clave, abre la clase y te deja como su docente en una sola
   transacción. Para volver a entrar después, usás **Ya tengo cuenta** con tu nombre y contraseña.
3. Elegir la clase, cargar algún premio y copiar el **link de la clase** (lleva el nombre,
   p. ej. `#3ro-b-matematica`). Los nombres son únicos, así que el link resuelve a una sola
   clase; un `#0` viejo también sigue funcionando.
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
   `ignition/parameters.besu.json`.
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

La ruta `/classroom` es la nueva consola, que se conecta con MetaMask (sin contraseña ni sesión).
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
contracts/CriptoClaseToken.sol   El contrato
test/                            195 tests
  CriptoClaseToken.ts              token, tope global, política de transferencias, admin
  Classes.ts                       ciclo de vida de una clase, código de invitación, asignación por clase
  Enrollment.ts                    asientos, keystores, liberar un nombre
  RewardShop.ts                    catálogo y canjes, por clase
  Keystore.ts                      el cifrado AES-GCM, fuera del navegador
  StudentLifecycle.ts              cripto real + cadena real, de punta a punta
  Vouchers.ts                      tarjetas QR: registro, activación, cobro EIP-712, tamaño del bytecode
  VoucherKeys.ts                   cifrado de claves de tarjeta, formato del enlace y del fragmento
  VoucherClaim.ts                  las comprobaciones previas de la pantalla de cobro
ignition/                        Despliegue; el admin y el hash del código son parámetros
scripts/                         _chain, sync-contract, create-class, seed-shop, reward
dapp/src/lib/                    identity, keystore, session, token, hooks
dapp/src/components/             AccessScreen, JoinClass, CreateClass, ChangePasswordForm,
                                 TeacherClasses, Roster, ClassQrCode, catálogo, historial, formularios
```

| Script | Qué hace |
|---|---|
| `npm test` | Corre la suite completa |
| `npm run node` | Nodo local con gas a precio cero |
| `npm run deploy:local` | Despliega, habilita el código de arranque y sincroniza la ABI |
| `npm run class:create` | Abre una clase desde la terminal (cuenta dev = admin + docente) |
| `npm run seed:shop` | Carga premios de ejemplo en una clase |
| `npm run reward` | Premia a un alumno ya anotado |
| `npm run sync:contract` | Copia ABI + dirección a la dApp |

> Los tests de la raíz importan módulos de la dApp (`identity.ts`, `keystore.ts` y los de
> tarjetas: `voucherKeys.ts`, `voucherClaim.ts`) usando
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
  No hay tope por clase: al crear cada clase se elige solo su asignación inicial.
- **No hay recuperación de contraseña, ni del docente ni del alumno.** Nadie tiene una copia:
  ni el admin, ni el contrato. Un alumno tiene `releaseSeat` (libera el nombre y deja el saldo
  viejo inalcanzable); un docente que olvida su contraseña pierde el manejo de sus clases. Es
  una consecuencia del diseño, no un bug.
- **El link de la clase ya no es un secreto, y no pretende serlo.** Con la contraseña puesta,
  el nombre en el link no protege nada: cualquiera puede probar nombres (o un `#0`) y anotarse
  en una clase ajena. Anotarse no otorga nada, y el docente tiene `setClassOpen` para cerrar la
  inscripción una vez empezado el curso, más `releaseSeat` para echar a un colado. Aun así, es
  un hueco: no hay nada que impida el ruido, solo que sea inútil.
- **Un alumno en dos clases tiene dos cuentas y dos contraseñas.** Los saldos quedan separados,
  que es lo que se quería, pero nadie le avisa que son cuentas distintas.
- **El listado se lee entero en cada refresco.** `getStudents`, `getRewards` y
  `getRedemptions` devuelven todo en una sola llamada, lo cual está bien para un aula y no
  escalaría a una facultad.











  1) "¿Anda con otro nodo?" — depende de qué querés decir con "otro nodo"

  Acá hay que separar DOS cosas que la palabra "distribuida" mezcla:

  Caso A — otro nodo de la MISMA red (peer). Sí, anda perfecto. Eso es LITERALMENTE lo que significa una blockchain
  distribuida: muchos nodos que replican el mismo estado por consenso. Si levantás una red privada de verdad (varios
  nodos geth/besu peereados), todos comparten el mismo contrato, los mismos saldos, todo. La dApp solo necesita apuntar
  a la URL RPC de cualquiera de esos nodos y ve lo mismo. Un alumno se conecta al nodo del aula, otro al del
  laboratorio, y ven el mismo saldo. Ese es el punto de la tecnología.

  Caso B — otro nodo INDEPENDIENTE (otra cadena). No, no anda — y no debería. Si prendés un segundo hardhat node aparte,
  es otro universo: otro estado, otro deploy, otros saldos. No se sincronizan porque no son la misma red. La clase que
  creaste en uno no existe en el otro.

  Y acá está el detalle honesto de HOY: mirá wagmi.ts y session.tsx — el transporte es http() sin URL, o sea
  localhost:8545 fijo, y una sola cadena (id 31337). Ahora mismo esto es un solo nodo local, no una red distribuida
  real. Para el Caso A de verdad, faltaría: montar la red multi-nodo con consenso, y hacer configurable la URL RPC en la
  dApp (hoy está hardcodeada). La arquitectura lo permite sin drama — es infra, no un cambio de diseño.

  2) Transferir CCL entre alumnos, como MetaMask — acá frená

  Esto hoy está bloqueado a propósito, no es que falte. Mirá el contrato, línea 959:

  solidity
  if (!isMint && !isBurn && !_isTeacher[from] && !_isTeacher[to]) {
      revert PeerTransferNotAllowed(from, to);
  }

  Un CCL significa una participación validada por el docente. Si dos alumnos pudieran transferirse tokens libremente, un
  saldo dejaría de probar que se ganó algo — Pedro le "vende" 10 CCL a Juan, y ahora el saldo de Juan es mentira. Por
  eso el token solo se mueve: docente→alumno (mint), alumno→canje (burn). Nada de alumno↔alumno.

  Entonces "que funcione como MetaMask" NO es agregar un botón — es sacar esa regla, y eso cambia lo que el token ES. Es
  una decisión tuya de producto, y es un fork real:

  - Como está (recomendado para lo educativo): el saldo prueba mérito. No hay mercado negro de puntos entre pibes.
  - Abierto tipo MetaMask: transferencia libre por dirección, pero el CCL pasa a ser una moneda común y corriente — el
    saldo ya no significa "esto me lo gané en clase".

  No lo toco hasta que me digas, porque romperías el invariante central del proyecto. ¿Querés abrir la transferencia
  libre entre alumnos, o preferís mantener la regla de que el saldo = mérito?

  3) "Cambio el link y sigue logueado" — está bien, y te explico por qué

  Es correcto, y es a propósito. La sesión no vive en el link, vive en localStorage (criptoclase.session.v2), atada a tu
  cuenta (tu clave privada), no a la clase.

  Mirá cómo decide page.tsx qué mostrarte:
  - Si NO hay sesión → muestra AccessScreen, y AHÍ el #link importa: sirve para elegir a qué clase te anotás.
  - Si HAY sesión → muestra tu panel directo, usando session.classId. El # de la URL ni se lee.

  O sea: el link solo manda antes de entrar. Una vez logueado, la app sigue tu sesión, no la URL. Por eso cambiar el #
  no hace nada hasta que cerrás sesión.

  ¿Por qué está diseñado así? Porque un alumno pertenece a una clase por cuenta. Cambiar de clase no es cambiar el link,
  es cerrar sesión y entrar a la otra clase (que además tiene su propia cuenta y contraseña — dos clases, dos cuentas).
  Si querés, se puede cambiar el comportamiento para que al cambiar el link estando logueado te pregunte "¿querés ir a
  esta otra clase?", pero hoy la sesión gana a propósito.




que tan lejos esta de metamask y eso ? me convendria que tengan un metamask ?  -> q tanto me aleje del modelado principal ? XD