# Tarjeta digital Allister Eyewear

Tres formatos para llevar la tarjeta en el teléfono. Todo se genera desde `marca/`:

```sh
cd marca && npm install
npm run wallet:images   # icon/logo/thumbnail 1x/2x/3x + foto de la vCard + public/apple-icon.png
npm run wallet:vcard    # card/allister-eyewear.vcf, public/tarjeta.vcf, card/qr-vcard.* y public/assets/img/brand/qr-tarjeta.svg
npm run wallet:apple    # card/allister-eyewear.pkpass (requiere certificados Apple, ver abajo)
```

## 1. vCard (funciona hoy, iOS y Android)

- `card/allister-eyewear.vcf`: contacto completo con foto, WhatsApp, web, presentación, Instagram, TikTok y dirección.
- `public/tarjeta.vcf`: misma vCard servida por la tienda en `https://allister-eyewear.com/tarjeta.vcf`. Al abrir ese link en el teléfono se ofrece "Agregar contacto".
- `card/qr-vcard.png`: QR con la vCard compacta embebida. La cámara del teléfono lo lee sin internet y ofrece guardar el contacto.

Datos en `wallet/brand.mjs`. Cambia ahí y vuelve a correr `wallet:vcard`.

La tienda sirve `public/tarjeta.vcf` con `Content-Type: text/vcard` (cabecera en `next.config.ts`).
Sin ese tipo iOS baja el archivo a Archivos en vez de abrir Contactos, por eso el enlace de
`/tarjeta` **no** lleva atributo `download`.

## 2. Apple Wallet (.pkpass) — ya firmado

Modelo listo en `wallet/allister.pass/` (pass genérico, fondo tinta, dorado, QR a la presentación, contacto al reverso). Apple exige firmar el pase con un certificado de la cuenta de desarrollador. Sin eso el iPhone no lo abre.

Estado: hecho. Team ID `KM9R8VX2X4`, certificado del Pass Type ID válido hasta el 24-10-2027,
certificados en `~/allister-certs/` (fuera del repo) y las cinco variables cargadas en Vercel
Production. El QR del pase apunta a `https://allister-eyewear.com/tarjeta`.

Pasos, una sola vez (llave y CSR ya generados con openssl en `~/allister-certs/`, sin Keychain):

1. Cuenta Apple Developer activa (correo "Welcome to the Apple Developer Program").
2. https://developer.apple.com/account/resources/identifiers/list/passTypeId > "+" > Pass Type IDs. Description `Tarjeta Allister`, Identifier `pass.com.allister-eyewear.tarjeta`. Register.
3. Entrar al Pass Type ID recién creado > "Create Certificate" > subir `~/allister-certs/pass.certSigningRequest` > descargar `pass.cer` a `~/allister-certs/`.
4. Descargar WWDR G4 desde https://www.apple.com/certificateauthority/ (`AppleWWDRCAG4.cer`) a `~/allister-certs/`.
5. Team ID: https://developer.apple.com/account > Membership details.
6. Convertir a PEM:

```sh
cd ~/allister-certs
openssl x509 -inform DER -in AppleWWDRCAG4.cer -out wwdr.pem
openssl x509 -inform DER -in pass.cer -out signerCert.pem
```

7. Firmar:

```sh
APPLE_TEAM_ID=XXXXXXXXXX \
APPLE_PASS_TYPE_ID=pass.com.allister-eyewear.tarjeta \
APPLE_WWDR_PEM=~/allister-certs/wwdr.pem \
APPLE_SIGNER_CERT_PEM=~/allister-certs/signerCert.pem \
APPLE_SIGNER_KEY_PEM=~/allister-certs/signerKey.pem \
npm run wallet:apple
```

Resultado: `card/allister-eyewear.pkpass`. Enviarlo por AirDrop, correo o subirlo a la web con `Content-Type: application/vnd.apple.pkpass`; al abrirlo en iPhone aparece "Agregar a Wallet".

### Link "Agregar a Wallet" en la tienda

La tienda ya sirve el pase firmado al vuelo en `https://allister-eyewear.com/tarjeta.pkpass` y la página `https://allister-eyewear.com/tarjeta` muestra el botón. Solo hay que cargar en Vercel (Production) los mismos certificados como variables de entorno:

| Variable | Valor |
|---|---|
| `APPLE_WALLET_TEAM_ID` | Team ID |
| `APPLE_WALLET_PASS_TYPE_ID` | `pass.com.allister-eyewear.tarjeta` |
| `APPLE_WALLET_WWDR_PEM` | contenido de `wwdr.pem` (multilínea o base64) |
| `APPLE_WALLET_SIGNER_CERT_PEM` | contenido de `signerCert.pem` |
| `APPLE_WALLET_SIGNER_KEY_PEM` | contenido de `signerKey.pem` |
| `APPLE_WALLET_SIGNER_KEY_PASS` | vacío (la llave generada no tiene passphrase) |

Mientras falten, `/tarjeta.pkpass` redirige a `/tarjeta` y el botón de Wallet no se muestra. Ambas rutas funcionan aunque `COMING_SOON=1`.

`/tarjeta` es una página estática: `appleWalletConfigured()` se evalúa al construir. Si se
agregan o cambian las variables en Vercel hay que **redesplegar** para que aparezca el botón.

Nunca subir los `.pem`/`.p12` al repo.

## Si cambia la URL pública de la tarjeta

Hoy todo apunta a `https://allister-eyewear.com/tarjeta`, pero ese dominio todavía lo sirve
Shopify: la app de Next está en Vercel sin dominio propio. Al definir la URL definitiva
(por ejemplo `tarjeta.allister-eyewear.com`) hay que tocar tres lugares y volver a generar:

1. `wallet/brand.mjs` → `card` y `cardPretty`.
2. `wallet/allister.pass/pass.json` y `src/features/card/pass/pass.json` → `barcodes[0].message` y `altText`, más el backField `b-tarjeta`.
3. `src/app/(site)/tarjeta/page.tsx` → `CARD_URL`.

Después: `npm run wallet:vcard` (regenera el QR de la web) y `npm run wallet:apple` (regenera el pase).

## 3. Google Wallet (Android)

Requiere cuenta de Google Wallet API Issuer (gratis, aprobación manual de Google) y una service account. No está implementado; cuando exista el Issuer ID se arma una clase `generic` y un botón "Add to Google Wallet" firmado con JWT. Mientras tanto la vCard cubre Android.

## Alternativa sin cuenta Apple

Servicios como Pass2U o PassKit alojan el certificado y permiten subir el diseño (usar `wallet/allister.pass/` como referencia de colores, textos y assets). Cobran por pase o por mes.
