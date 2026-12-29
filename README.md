# Descripción



## Correr en dev


1. Clonar el repositorio.
2. Crear una copia del ```.env.template``` y renombrarlo a ```.env``` y cambiar las variables de entorno.
3. Instalar dependencias ```npm install```
4. Levantar la base de datos ```docker compose up -d```
5. Correr las migraciones de Primsa ```npx prisma migrate dev```
6. Ejecutar seed ```npm run seed```
7. Correr el proyecto ```npm run dev```




## Correr en prod
## Iniciar sesión con Google

Crea un Client ID OAuth de tipo **Aplicación web** en Google Cloud y agrega los orígenes del frontend, por ejemplo `http://localhost:3000` y `https://thenextticket.com`. Mantén esos orígenes en `ALLOWED_ORIGINS` cuando corresponda en la API.

- Backend: `GOOGLE_CLIENT_ID` con el Client ID web. Aplica la migración de Prisma antes de habilitar Google.
- Frontend: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` con el mismo Client ID. Establécelo antes de compilar el frontend.

Este flujo usa Google Identity Services en modo popup. No necesita una URI de redirección OAuth ni el Client Secret. El acceso por correo se mantiene disponible. [Guía de Google Identity Services](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## API de soporte

Consulta el [contrato de casos y compras vinculadas](docs/support-api.md) para integrar los paneles del frontend.
