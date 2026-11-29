/**
 * @file Módulo de configuración y conexión a MongoDB.
 * @description Gestiona la conexión persistente con la base de datos mediante el driver
 * nativo de MongoDB, reutilizando la instancia activa entre peticiones.
 */

import 'dotenv/config';
import { MongoClient } from 'mongodb';

/**
 * Cadena de conexión a MongoDB obtenida de las variables de entorno.
 * @type {string|undefined}
 */
const uri = process.env.MONGODB_URI;

/**
 * Nombre de la base de datos objetivo en MongoDB.
 * @type {string|undefined}
 */
const dbName = process.env.DB_NAME;

/**
 * Instancia en caché de la base de datos conectada.
 * @type {import('mongodb').Db|null}
 */
let db = null;

/**
 * Establece la conexión con MongoDB y reutiliza la instancia activa si ya existe.
 * @returns {Promise<import('mongodb').Db>} Instancia de la base de datos conectada.
 * @throws {Error} Si falla la conexión de red o la autenticación con MongoDB.
 */
export async function connectDB() {
    if (db) return db;
    try {
        const client = new MongoClient(uri);
        await client.connect();
        db = client.db(dbName);
        return db;
    } catch (error) {
        console.error('Error connecting to MongoDB:', error);
        throw error;
    }
}