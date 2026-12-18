{ pkgs, ... }: {
  users.users.hyprstack = {
    isNormalUser = true;
    shell = pkgs.fish;
    description = "Hyprstack profile";
    hashedPassword = "$y$j9T$.kx48tyWIfWmFK4LKyh/S.$/4wJFD1hAaZgXGCbuYO8czjoKkR9P2tz4WaCNSc0JA2";
    extraGroups = [
      "networkmanager"
      "uinput"
      "video"
      "render"
    ];
  };
}
