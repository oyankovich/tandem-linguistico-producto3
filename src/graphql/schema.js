/**
 * @file Esquema principal de GraphQL de la aplicación.
 * @description Centraliza e integra todas las consultas (Query) y mutaciones (Mutation)
 * de los módulos de usuarios, intercambios y selecciones en un único esquema ejecutable.
 */

import {
    GraphQLSchema,
    GraphQLObjectType,
    GraphQLString
} from 'graphql';

import {
    usuariosQuery,
    usuariosMutation
} from './usuarios.js';

import {
    intercambiosQuery,
    intercambiosMutation
} from './intercambios.js';

import {
    seleccionesQuery,
    seleccionesMutation
} from './selecciones.js';

/**
 * Tipo raíz de consultas (Query) que agrupa todas las operaciones de lectura de la API.
 * @type {GraphQLObjectType}
 */
const RootQuery = new GraphQLObjectType({
    name: 'RootQueryType',
    fields: {
        ping: {
            type: GraphQLString,
            /**
             * Comprueba que el servidor GraphQL está activo y responde correctamente.
             * @returns {string} Mensaje de confirmación del estado del servidor.
             */
            resolve() {
                return 'Servidor GraphQL y MongoDB operativos';
            }
        },
        ...usuariosQuery,
        ...intercambiosQuery,
        ...seleccionesQuery
    }
});

/**
 * Tipo raíz de mutaciones (Mutation) que agrupa todas las operaciones de escritura de la API.
 * @type {GraphQLObjectType}
 */
const RootMutation = new GraphQLObjectType({
    name: 'RootMutationType',
    fields: {
        ...usuariosMutation,
        ...intercambiosMutation,
        ...seleccionesMutation
    }
});

/**
 * Esquema GraphQL completo exportado para ser consumido por el middleware HTTP en index.js.
 * @type {GraphQLSchema}
 */
export default new GraphQLSchema({
    query: RootQuery,
    mutation: RootMutation
});