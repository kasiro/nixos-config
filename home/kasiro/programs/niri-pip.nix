# ~/nixos-config/pkgs/niri-pip.nix
{ pkgs, lib, ... }:
let
  niri-pip = pkgs.rustPlatform.buildRustPackage rec {
    pname = "niri-pip";
    version = "0.3.2";

    src = pkgs.fetchFromGitHub {
      owner = "t1ktakdev";
      repo = "niri-pip";
      rev = "v${version}";
      hash = "sha256-ArpJiP/wLEaeXu5KRihonRQRQEl+maJH8Vbh40bBXqM="; # подставьте реальный хэш
    };

    cargoHash = "sha256-wDaI8Wh+6rQqJrePn5LeV9MqwwQI4Ud38gCoR9daado="; # подставьте реальный хэш

    nativeBuildInputs = with pkgs; [ pkg-config ];
    buildInputs = with pkgs; [ openssl ];

    # при необходимости добавьте postInstall или meta
  };
in {

  systemd.user.services.niripip = {
    Unit.Description = "niri-pip daemon";
    Service = {
      ExecStart = "${niri-pip}/bin/niripipd";
      Restart = "on-failure";
    };
    Install.WantedBy = [ "graphical-session.target" ];
  };

  home.packages = with pkgs; [
    niri-pip
    (pkgs.runCommand "niripip-toggle-follow" {} ''
        mkdir -p $out/bin
        cp ${./niripip-toggle-follow} $out/bin/niripip-toggle-follow
        chmod +x $out/bin/niripip-toggle-follow
    '')
  ];
}
