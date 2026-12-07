{ lib, ... }:
let
  dir = ./.;

  ignored = [
    "default.nix"
    "cursor.nix"
  ];

  entries = builtins.readDir dir;

  modules = lib.filterAttrs (
    name: type:
    !(builtins.elem name ignored)
    && (type == "directory" || (type == "regular" && lib.hasSuffix ".nix" name))
  ) entries;
in
{
  imports =
    [
      ../common
    ]
    ++ (map (name: dir + "/${name}") (builtins.attrNames modules));
}
