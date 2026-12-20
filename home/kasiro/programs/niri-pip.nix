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

    cargoHash = pkgs.lib.fakeHash; # подставьте реальный хэш

    nativeBuildInputs = with pkgs; [ pkg-config ];
    buildInputs = with pkgs; [ openssl ];

    # при необходимости добавьте postInstall или meta
  };
in {
  home.packages = with pkgs; [
    niri-pip
  ];
}
