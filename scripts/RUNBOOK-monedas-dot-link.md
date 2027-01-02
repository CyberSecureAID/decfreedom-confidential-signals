# Coherencia de monedas on-chain: Atlas = DOT, Orion = LINK

Objetivo: que los analistas del sitio desplegado publiquen señales de la MISMA moneda
que su track record (Atlas en DOT, Orion en LINK), en vez de BNB/ETH.

Todo el codigo ya esta listo. Solo hay que correr estos pasos **con tus claves**
(Claude nunca las ve). Son testnet (BSC Chapel).

## Direcciones de los analistas (sus fotos ya estan mapeadas en el front)

- Atlas -> wallet `0x4b38ab60f87184bedcdeae098555e13674632b44` (foto atlas.webp) -> **DOT**
- Orion -> wallet `0x0a5a3da48f17f371a9afcb2e38adca97b6da23c5` (foto forge.webp) -> **LINK**

Cada wallet necesita un poco de tBNB para gas (faucet oficial de BNB testnet).

## Variables de entorno

```
export BSC_TESTNET_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545
export DEPLOYER_PRIVATE_KEY=0x...   # owner del contrato (registra los feeds)
export KEEPER_PRIVATE_KEY=0x...     # keeper (despliega los mocks y actualiza precios)
```

## Paso 1 — Registrar los feeds DOT/USDT y LINK/USDT (una sola vez)

Despliega un MockPriceFeed para DOT y LINK y los registra en el contrato. Es idempotente:
si un par ya existe, lo salta. Deja los nuevos en `deployments.bscTestnet.json`.

```
node scripts/market-feeds.mjs
```

Al terminar, **commitea** el `deployments.bscTestnet.json` actualizado y deja que Pages
redepliegue: asi el front reconoce DOT/USDT y LINK/USDT (nombre, logo y velas ya estan
soportados desde el PR de monedas).

## Paso 2 — Mantener el keeper corriendo

El keeper ahora tambien espeja DOTUSDT y LINKUSDT de Binance spot a esos feeds cada ~10 min
(ya agregado a `SYMBOLS`). Si ya lo tienes en `keeper-loop.yml`, no hay que hacer nada.
Manual:

```
node scripts/keeper.mjs
```

## Paso 3 — Publicar señales, UNA moneda por analista

La variable `ANALYST_PAIR` fuerza una sola moneda. Corre una vez por analista (o en el
workflow `signals.yml` con matriz):

```
# Atlas -> DOT
ANALYST_NAME=Atlas ANALYST_PAIR=DOT/USDT  ANALYST_PRIVATE_KEY=0x<clave_atlas> node scripts/analyst.mjs

# Orion -> LINK
ANALYST_NAME=Orion ANALYST_PAIR=LINK/USDT ANALYST_PRIVATE_KEY=0x<clave_orion> node scripts/analyst.mjs
```

La primera corrida registra al analista (nombre + fee) si aun no existe. `ANALYST_PAIR`
sin definir mantiene el comportamiento viejo (BNB + la mas fuerte), por si quieres volver.

## Las señales viejas (BNB/ETH)

Las que ya estan on-chain **caducan solas** a las 24 h (duracion de cada señal). A partir de
este setup las nuevas ya son DOT/LINK. Si quieres quitarlas antes, usa "Close now" en cada una.

## Nota sobre precios del track record

El track record de LINK (Orion) usa precios ~7-12, acordes al LINK real. El de DOT (Atlas)
usa precios ~0.5-1.2; si el DOT real en Binance esta mas alto, la escala del track record
no coincidira con el precio de la señal en vivo. Si eso importa para el video, habria que
regenerar el backtest de Atlas sobre DOT real. La COHERENCIA DE MONEDA (DOT con DOT) si
queda resuelta con este setup.
