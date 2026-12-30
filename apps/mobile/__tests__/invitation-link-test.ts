import {
  buildWebInvitationLink,
  getInvitationToken,
  getPasswordResetToken,
} from "../invitationLink";

describe("invitation links", () => {
  test("extracts a token from the Home Manager scheme", () => {
    expect(
      getInvitationToken("homemanager://invite?token=secure-token_123"),
    ).toBe("secure-token_123");
  });

  test("ignores unrelated or incomplete links", () => {
    expect(getInvitationToken("homemanager://account?token=secret")).toBeNull();
    expect(getInvitationToken("homemanager://invite")).toBeNull();
    expect(getInvitationToken(null)).toBeNull();
    expect(getInvitationToken("https://casa.troto.es/#reset-password?token=other")).toBeNull();
    expect(getInvitationToken("https://casa.troto.es/#invite?token=%broken")).toBeNull();
  });

  test("opens a browser link and keeps the token out of the request URL", () => {
    const url = buildWebInvitationLink("https://casa.troto.es", "token_123");
    expect(url).toBe("https://casa.troto.es/#invite?token=token_123");
    expect(getInvitationToken(url)).toBe("token_123");
    expect(getPasswordResetToken(url)).toBeNull();
  });

  test("extracts a password reset token", () => {
    expect(
      getPasswordResetToken("homemanager://reset-password?token=reset_456"),
    ).toBe("reset_456");
    expect(
      getPasswordResetToken("homemanager://invite?token=reset_456"),
    ).toBeNull();
  });
});
