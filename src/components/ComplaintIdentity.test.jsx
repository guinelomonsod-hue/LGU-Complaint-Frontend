import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ComplaintIdentity from "./ComplaintIdentity";

const renderIdentity = (complaint) =>
  renderToStaticMarkup(<ComplaintIdentity complaint={complaint} />);

const privateCitizen = {
  full_name: "Private Citizen",
  email: "private@example.com",
};

describe("ComplaintIdentity", () => {
  it.each([false, 0, "0"])(
    "shows the citizen name and email when is_anonymous is %s",
    (is_anonymous) => {
      const markup = renderIdentity({ is_anonymous, citizen: privateCitizen });

      expect(markup).toContain("Private Citizen");
      expect(markup).toContain("private@example.com");
    },
  );

  it.each([true, 1, "1"])(
    "hides the citizen name and email when is_anonymous is %s",
    (is_anonymous) => {
      const markup = renderIdentity({ is_anonymous, citizen: privateCitizen });

      expect(markup).toContain("Anonymous complainant");
      expect(markup).not.toContain("Private Citizen");
      expect(markup).not.toContain("private@example.com");
    },
  );

  it.each([undefined, null, "unknown", 2])(
    "fails closed for unsupported is_anonymous value %s",
    (is_anonymous) => {
      const markup = renderIdentity({ is_anonymous, citizen: privateCitizen });

      expect(markup).toContain("Citizen information unavailable");
      expect(markup).not.toContain("Private Citizen");
      expect(markup).not.toContain("private@example.com");
    },
  );

  it("handles a missing citizen relationship without crashing", () => {
    const markup = renderIdentity({ is_anonymous: false });

    expect(markup).toContain("Citizen");
    expect(markup).toContain("Email unavailable");
  });

  it("handles missing name and email without crashing", () => {
    const markup = renderIdentity({ is_anonymous: false, citizen: {} });

    expect(markup).toContain("Citizen");
    expect(markup).toContain("Email unavailable");
  });

  it("fails closed when is_anonymous is missing", () => {
    const markup = renderIdentity({ citizen: privateCitizen });

    expect(markup).toContain("Citizen information unavailable");
    expect(markup).not.toContain("Private Citizen");
    expect(markup).not.toContain("private@example.com");
  });
});
