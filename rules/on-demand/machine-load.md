# Testing timing on a shared machine

Read before writing a script that burns CPU on several processes or workers to test timing.

This machine is shared. Don't create load to test timing: it slows every other session and makes their tests fail. Prove it by design instead: count the work, measure the process's own CPU time, or compare with a baseline in the same process. If only real contention will do, ask the human first, with a size and a time limit.
