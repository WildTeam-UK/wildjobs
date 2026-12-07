import { expect, it } from "vitest";
import { browserReadRequest } from "../lib/source-render";

it("permits observed public job searches and query-only GraphQL without permitting application mutations", () => {
  const headers = {
    "content-type": "application/x-www-form-urlencoded",
    cookie: "anonymous-session=public",
    authorization: "must-not-forward",
  };
  expect(
    browserReadRequest(
      "POST",
      new URL("https://jobs.example.org/Search/JobsSearchResults"),
      "keywords=&page=1",
      headers,
    ),
  ).toMatchObject({
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    browser: true,
    publicHeaders: { cookie: "anonymous-session=public" },
  });
  expect(
    browserReadRequest("GET", new URL("https://jobs.example.org/list"), " ", headers)?.publicHeaders,
  ).not.toHaveProperty("authorization");
  expect(
    browserReadRequest(
      "POST",
      new URL("https://jobs.example.org/graphql"),
      JSON.stringify({ query: "query { jobs { title } }" }),
      { "content-type": "application/json" },
    ),
  ).not.toBeNull();
  for (const [path, body] of [
    ["/graphql", JSON.stringify({ query: "mutation { applyForJob { id } }" })],
    ["/search/deleteCandidate", "id=1"],
    ["/application/upload", "jobs=1"],
    ["/jobs/search", "password=secret"],
  ])
    expect(browserReadRequest("POST", new URL("https://jobs.example.org" + path), body, headers)).toBeNull();
});
