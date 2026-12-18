/* AIC Creator Platform: what a signed-in area shows in the page's place while the next page loads (each area's
   loading.tsx). The top bar and tabs stay; a slim bar moves under them, shown only after a moment so a quick page
   doesn't flash it. Without it a tab click showed nothing until the whole next page had arrived. */
export function PageLoading() {
  return (
    <main className="o-appMain" id="main" tabIndex={-1} aria-busy="true">
      <div className="o-pageLoading" role="status">
        <span className="sr-only">Loading</span>
      </div>
    </main>
  );
}
