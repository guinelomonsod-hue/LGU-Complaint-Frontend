import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ComplaintIdentity from "./ComplaintIdentity";

const renderIdentity = (complaint) =>
  renderToStaticMarkup(<ComplaintIdentity complaint={complaint} />);

describe("ComplaintIdentity", () => {
  it("hides name and email for anonymous complaints", () => {
    const markup = renderIdentity({
      is_anonymous: true,
      citizen: { full_name: "Private Citizen", email: "private@example.com" },
    });

    expect(markup).toContain("Anonymous complainant");
    expect(markup).not.toContain("Private Citizen");
    expect(markup).not.toContain("private@example.com");
  });

  it("shows available name and email for non-anonymous complaints", () => {
    const markup = renderIdentity({
      is_anonymous: false,
      citizen: { full_name: "Public Citizen", email: "public@example.com" },
    });

    expect(markup).toContain("Public Citizen");
    expect(markup).toContain("public@example.com");
  });

  it("uses safe fallbacks when citizen details are missing", () => {
    expect(renderIdentity({ is_anonymous: false })).toContain("Citizen");
    expect(renderIdentity({ is_anonymous: false })).toContain("Email unavailable");
    expect(renderIdentity({ is_anonymous: false, citizen: { id: "citizen-id" } }))
      .not.toContain("citizen-id");
  });

  it("fails closed when the anonymity flag is missing", () => {
    const markup = renderIdentity({
      citizen: { full_name: "Private Citizen", email: "private@example.com" },
    });

    expect(markup).toContain("Citizen information unavailable");
    expect(markup).not.toContain("Private Citizen");
    expect(markup).not.toContain("private@example.com");
  });
});
