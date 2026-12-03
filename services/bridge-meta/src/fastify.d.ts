import "fastify";

declare module "fastify" {
  interface FastifyRequest {
    /** Raw JSON body, retained so Meta's HMAC can be verified exactly. */
    rawBody?: Buffer;
    /** Account ids whose app secret matched this webhook's HMAC. */
    signedAccountIds?: ReadonlySet<string>;
  }
}
