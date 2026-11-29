/**
 * @file Módulo GraphQL de intercambios seleccionados por el usuario.
 * @description Gestiona la lista personal de favoritos ("Mi selección") en la colección
 * "seleccionados" de MongoDB, portando las operaciones obtenerSeleccionados,
 * guardarSeleccionado y borrarSeleccionado del Producto 2.
 */

import {
    GraphQLObjectType,
    GraphQLString,
    GraphQLID,
    GraphQLList,
    GraphQLNonNull
} from 'graphql';

import { ObjectId } from 'mongodb';
import { connectDB } from '../config/db.js';
import { requiereAutenticacion } from './auth.js';

/**
 * Tipo GraphQL que representa un intercambio guardado en la selección personal de un usuario.
 * Equivale al objeto almacenado en "seleccionados" en el Producto 2.
 * @type {GraphQLObjectType}
 */
const SeleccionadoType = new GraphQLObjectType({
    name: 'Seleccionado',
    fields: {
        id: {
            type: GraphQLID,
            /**
             * Convierte el ObjectId del intercambio original a cadena de texto.
             * @param {Object} seleccionado Documento almacenado en la colección "seleccionados".
             * @returns {string} Identificador del intercambio seleccionado en formato texto.
             */
            resolve: seleccionado => seleccionado.intercambioId.toString()
        },
        titulo: { type: GraphQLString },
        email: { type: GraphQLString },
        fecha: { type: GraphQLString },
        idioma: { type: GraphQLString },
        nivel: { type: GraphQLString },
        descripcion: { type: GraphQLString },
        tipo: { type: GraphQLString }
    }
});

/**
 * Convierte un identificador en formato texto a una instancia ObjectId de MongoDB.
 * @param {string} id Identificador del intercambio en formato hexadecimal.
 * @returns {ObjectId} Instancia de ObjectId válida para consultas en MongoDB.
 * @throws {Error} Si el identificador recibido no cumple el formato de ObjectId.
 */
function convertirId(id) {
    if (!ObjectId.isValid(id)) {
        throw new Error('ID no válido');
    }

    return new ObjectId(id);
}

// Consultas

/**
 * Objeto que agrupa las consultas (Query) GraphQL del módulo de selecciones.
 * @type {Object}
 */
export const seleccionesQuery = {

    seleccionados: {
        type: new GraphQLList(SeleccionadoType),
        /**
         * Devuelve los intercambios guardados en la selección del usuario autenticado.
         * Equivale a obtenerSeleccionados() del Producto 2.
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {Object} args Argumentos de la consulta (sin parámetros).
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<Array<Object>>} Lista de documentos seleccionados por el usuario.
         * @throws {Error} Si el usuario no ha iniciado sesión.
         */
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const db = await connectDB();

            return db.collection('seleccionados')
                .find({ usuarioId: usuario.id })
                .toArray();
        }
    }
};

// Modificaciones

/**
 * Objeto que agrupa las mutaciones (Mutation) GraphQL del módulo de selecciones.
 * @type {Object}
 */
export const seleccionesMutation = {

    guardarSeleccionado: {
        type: SeleccionadoType,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) }
        },
        /**
         * Añade un intercambio existente a la selección personal del usuario o actualiza sus datos si ya estaba guardado.
         * Equivale a guardarSeleccionado() del Producto 2.
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{id: string}} args Argumentos con el ID del intercambio a guardar.
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<Object>} Documento guardado o actualizado en la colección "seleccionados".
         * @throws {Error} Si no hay sesión, el ID es inválido, el intercambio no existe o el usuario no tiene permiso para verlo.
         */
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const intercambioId = convertirId(args.id);
            const db = await connectDB();

            const intercambio = await db.collection('intercambios')
                .findOne({ _id: intercambioId });

            if (!intercambio) {
                throw new Error('Intercambio no encontrado');
            }

            // Mismas reglas de visibilidad que el módulo de intercambios
            const puedeVerlo = usuario.rol === 'admin'
                || intercambio.estado === 'aceptado'
                || intercambio.creadoPor === usuario.id;

            if (!puedeVerlo) {
                throw new Error('Intercambio no encontrado');
            }

            const seleccionado = {
                usuarioId: usuario.id,
                intercambioId,
                titulo: intercambio.titulo,
                email: intercambio.email,
                fecha: intercambio.fecha,
                idioma: intercambio.idioma,
                nivel: intercambio.nivel,
                descripcion: intercambio.descripcion,
                tipo: intercambio.tipo
            };

            await db.collection('seleccionados').updateOne(
                { usuarioId: usuario.id, intercambioId },
                { $set: seleccionado },
                { upsert: true }
            );

            return seleccionado;
        }
    },

    borrarSeleccionado: {
        type: GraphQLString,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) }
        },
        /**
         * Elimina un intercambio de la selección personal del usuario autenticado.
         * Equivale a borrarSeleccionado() del Producto 2.
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{id: string}} args Argumentos con el ID del intercambio a retirar.
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<string>} Mensaje de confirmación de la eliminación.
         * @throws {Error} Si no hay sesión, el ID es inválido o el intercambio no figuraba en la selección del usuario.
         */
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const intercambioId = convertirId(args.id);
            const db = await connectDB();

            const resultado = await db.collection('seleccionados').deleteOne({
                usuarioId: usuario.id,
                intercambioId
            });

            if (resultado.deletedCount === 0) {
                throw new Error('Ese intercambio no está en tu selección');
            }

            return 'Intercambio quitado de la selección correctamente';
        }
    }
};