// The Occupop/Cezanne public GraphQL gateway has no robots resource: its
// catch-all returns this one missing-query error. This narrowly scoped exception
// does not accept other 400s, access denials, challenges or publisher exclusions.
export function occupopMissingPolicy(url: URL, status: number, contentType: string, body: string) {
  if (
    url.href !== "https://gateway.server.occupop.com/robots.txt" ||
    status !== 400 ||
    !/^application\/json(?:;|$)/i.test(contentType) ||
    body.length > 2000
  )
    return false;
  try {
    const value = JSON.parse(body);
    return (
      !value.data &&
      Array.isArray(value.errors) &&
      value.errors.length === 1 &&
      value.errors[0]?.message ===
        "GraphQL operations must contain a non-empty `query` or a `persistedQuery` extension." &&
      value.errors[0]?.extensions?.code === "BAD_REQUEST"
    );
  } catch {
    return false;
  }
}
