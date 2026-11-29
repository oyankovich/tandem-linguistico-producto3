/**
 * @file Punto de entrada principal del servidor Express y GraphQL.
 * @description Configura la aplicación Express, el middleware de lectura JSON,
 * el endpoint /graphql con extracción del contexto de autenticación JWT,
 * el manejo centralizado de errores y el arranque del servidor tras conectar
 * con MongoDB.
 */

import 'dotenv/config';
import express from 'express';
import { createHandler } from 'graphql-http/lib/use/express';
import schema from './graphql/schema.js';
import { connectDB } from './config/db.js';
import { verificarToken } from './graphql/auth.js';
import { crearUsuarioAdmin } from './graphql/usuarios.js';

/**
 * Instancia principal de la aplicación Express.
 * @type {import('express').Express}
 */
const app = express();

app.use(express.json());

app.all('/graphql', createHandler({
    schema,
    /**
     * Construye el contexto de cada petición GraphQL extrayendo y verificando
     * el token JWT enviado en la cabecera Authorization.
     * @param {import('express').Request} req Objeto de la petición HTTP entrante.
     * @returns {{usuario: {id: string, email: string, rol: string}|null}} Objeto de contexto con los datos del usuario autenticado o null.
     */
    context: (req) => {
        const authorization = req.headers.authorization;

        let usuario = null;

        if (authorization && authorization.startsWith('Bearer ')) {
            try {
                usuario = verificarToken(authorization.substring(7));
            } catch {
                usuario = null;
            }
        }

        return { usuario };
    }
}));

/**
 * Middleware global de captura de errores no controlados en Express.
 * @param {Error} err Error capturado durante el procesamiento de la petición.
 * @param {import('express').Request} req Objeto de la petición HTTP.
 * @param {import('express').Response} res Objeto de respuesta HTTP.
 * @param {import('express').NextFunction} next Función para delegar al siguiente middleware.
 * @returns {void}
 */
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Error interno del servidor' });
});

/**
 * Puerto HTTP en el que escuchará el servidor.
 * @type {number|string}
 */
const PORT = process.env.PORT || 3000;

/**
 * Inicializa la conexión a MongoDB, asegura la existencia del usuario
 * administrador por defecto y arranca la escucha del servidor HTTP.
 * @returns {Promise<void>}
 */
async function startServer() {
    try {
        await connectDB();
        await crearUsuarioAdmin();
        app.listen(PORT, () => {
            console.log(`Servidor escuchando en http://localhost:${PORT}/graphql`);
        });
    } catch (error) {
        console.error('Error al iniciar el servidor:', error);
        process.exit(1);
    }
}

startServer();