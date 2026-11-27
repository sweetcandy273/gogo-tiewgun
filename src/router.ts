import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    { path: '/', name: 'trips', component: () => import('./views/TripsView.vue') },
    {
      path: '/t/:slug',
      component: () => import('./views/trip/TripLayout.vue'),
      props: true,
      children: [
        { path: '', name: 'trip', component: () => import('./views/trip/OverviewView.vue') },
        { path: 'day/:n', name: 'day', component: () => import('./views/trip/DayView.vue'), props: true },
        { path: 'expenses', name: 'expenses', component: () => import('./views/trip/ExpensesView.vue') },
        { path: 'outfits', name: 'outfits', component: () => import('./views/trip/OutfitsView.vue') },
        { path: 'phrases', name: 'phrases', component: () => import('./views/trip/PhrasesView.vue') },
        { path: 'bookings', name: 'bookings', component: () => import('./views/trip/BookingsView.vue') },
        { path: 'info', name: 'info', component: () => import('./views/trip/InfoView.vue') },
        // plan editor (days + phrases); edit/day/:id uses the draft's ids, so reordering never opens the wrong day
        { path: 'edit', name: 'edit', component: () => import('./views/trip/GuideEditView.vue') },
        { path: 'edit/day/:id', name: 'edit-day', component: () => import('./views/trip/DayEditView.vue'), props: true },
        { path: 'edit/phrases', name: 'edit-phrases', component: () => import('./views/trip/PhrasesEditView.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
