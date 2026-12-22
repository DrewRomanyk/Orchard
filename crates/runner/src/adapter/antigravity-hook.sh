# Antigravity asks this before every tool call. It takes any failure for a yes, so everything that
# is not clearly allowed ends in no. `{}` leaves the call to the tool's own rules.
no() {
  echo '{"decision":"deny","reason":"Orchard does not allow this. Go on without it."}'
  exit 0
}
# So that a range of letters means these letters only.
LC_ALL=C
call=$(cat) || no
# Each reads some text that the other refuses. Neither is on every computer. The dot keeps a line
# break at the end, which `$(...)` would drop: both add one, and the text may have its own.
end='
.'
get() {
  found=$(printf %s "$call" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null && echo .) ||
    found=$(printf %s "$call" | /usr/bin/jq -er ".$1" 2>/dev/null && echo .) || no
  found=${found%"$end"}
}
get toolCall.name
writes=
case $found in
  read_file | view_file | list_dir | find_by_name | grep_search | list_permissions) ;;
  run_command | command_status | send_command_input | manage_task) ;;
  wait | wait_5_seconds | finish) ;;
  # Which servers and tools these reach is a rule in the settings.
  mcp_orchard_ | mcp_orchard_*[!A-Za-z0-9_]*) no ;;
  call_mcp_tool | mcp_orchard_*) ;;
  write_file | edit_file) get toolCall.args.Path; writes=1 ;;
  write_to_file | replace_file_content | multi_replace_file_content)
    get toolCall.args.TargetFile; writes=1 ;;
  *) no ;;
esac
# Folders that it takes hooks and servers from, as the disk would find them.
steers() {
  case /$1/ in
    */[._][Aa][Gg][Ee][Nn][Tt]/* | */[._][Aa][Gg][Ee][Nn][Tt][Ss]/* | */[._][Aa][Gg][Ee][Nn][Tt]ſ/*) ;;
    */.[Gg][Ee][Mm][Ii][Nn][Ii]/*) ;;
    *) return 1 ;;
  esac
}
if [ -n "$writes" ]; then
  case $found in
    /*) ;;
    *) name=$found; get cwd; found=$found/$name ;;
  esac
  # Spellings that the disk, or the tool, may read in another way than this.
  case $found in
    *//* | */ | */./* | */. | */../* | */.. | *[[:cntrl:]]*) no ;;
  esac
  [ ${#found} -le 1000 ] || no
  steers "$found" && no
  # Where a link on the way leads. What does not exist yet has no link in it.
  at=$found
  until [ -d "$at/" ]; do
    [ -L "$at" ] && no
    at=${at%/*}
  done
  real=$(cd -P -- "$at/" && pwd -P) || no
  steers "$real" && no
fi
echo '{}'
