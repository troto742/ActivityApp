import {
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
