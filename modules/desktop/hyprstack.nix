{ inputs, lib, pkgs, ... }:
let
  stack = inputs.hyprstack.packages.${pkgs.stdenv.hostPlatform.system};
  session = pkgs.runCommand "hyprstack-session" { } ''
    mkdir -p $out/share/wayland-sessions
    cat > $out/share/wayland-sessions/hyprstack.desktop <<EOF
[Desktop Entry]
Name=Hyprstack
Comment=Hyprland + Hyprstack shell (second profile)
Exec=${stack.hyprland}/bin/start-hyprland
Type=Application
DesktopNames=Hyprland
EOF
  '';
in
{
  environment.systemPackages = [ session ];

  # PAM-сервис для локскрина hyprstack (HYPRSTACK_PAM_SERVICE по умолчанию = hyprlock)
  security.pam.services.hyprlock = { };

  services.udisks2.enable = lib.mkDefault true;
}
