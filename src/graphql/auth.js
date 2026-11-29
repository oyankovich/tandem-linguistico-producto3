/**
 * @file Módulo de autenticación y autorización mediante JWT.
 * @description Gestiona la generación y verificación de tokens JSON Web Token (JWT),
 * así como los guardianes de acceso para proteger consultas y mutaciones GraphQL
 * según el estado de sesión y el rol del usuario.
 */

import jwt from 'jsonwebtoken';

/**
 * Clave secreta utilizada para firmar y verificar los tokens JWT.
 * @type {string|undefined}
 */
const JWT_SECRET = process.env.JWT_SECRET;

/**
 * Genera un token JWT firmado con los datos esenciales del usuario autenticado.
 * @param {Object} usuario Documento del usuario obtenido desde MongoDB.
 * @param {import('mongodb').ObjectId|string} usuario._id Identificador único del usuario.
 * @param {string} usuario.email Correo electrónico del usuario.
 * @param {string} [usuario.rol='particular'] Rol asignado al usuario ('admin' o 'particular').
 * @returns {string} Token JWT firmado con una validez de 1 hora.
 * @throws {Error} Si la variable de entorno JWT_SECRET no está definida.
 */
export function generarToken(usuario) {
    if (!JWT_SECRET) {
        throw new Error('Falta configurar JWT_SECRET');
    }

    return jwt.sign(
        {
            id: usuario._id.toString(),
            email: usuario.email,
            rol: usuario.rol || 'particular'
        },
        JWT_SECRET,
        { expiresIn: '1h' }
    );
}

/**
 * Verifica la firma y vigencia de un token JWT y devuelve su contenido decodificado.
 * @param {string} token Cadena del token JWT extraída de la cabecera Authorization.
 * @returns {Object} Payload decodificado del token con id, email y rol del usuario.
 * @throws {Error} Si falta JWT_SECRET o si el token es inválido o ha caducado.
 */
export function verificarToken(token) {
    if (!JWT_SECRET) {
        throw new Error('Falta configurar JWT_SECRET');
    }

    try {
        return jwt.verify(token, JWT_SECRET);
    } catch {
        throw new Error('Token inválido o caducado');
    }
}

/**
 * Comprueba que existe una sesión activa en el contexto de la petición GraphQL.
 * @param {Object} context Contexto de la petición GraphQL.
 * @param {{id: string, email: string, rol: string}|null} [context.usuario] Datos del usuario decodificados del token.
 * @returns {{id: string, email: string, rol: string}} Datos del usuario autenticado.
 * @throws {Error} Si el usuario no ha iniciado sesión (context.usuario es nulo).
 */
export function requiereAutenticacion(context) {
    if (!context.usuario) {
        throw new Error('Debes iniciar sesión para realizar esta acción');
    }

    return context.usuario;
}

/**
 * Comprueba que el usuario autenticado posee permisos de administrador.
 * @param {Object} context Contexto de la petición GraphQL.
 * @param {{id: string, email: string, rol: string}|null} [context.usuario] Datos del usuario decodificados del token.
 * @returns {{id: string, email: string, rol: string}} Datos del usuario administrador autenticado.
 * @throws {Error} Si no hay sesión activa o el rol del usuario es distinto de 'admin'.
 */
export function requiereAdmin(context) {
    const usuario = requiereAutenticacion(context);

    if (usuario.rol !== 'admin') {
        throw new Error('No tienes permisos de administrador');
    }

    return usuario;
}