const axios = require('axios');
const { Log } = require('../logging_middleware');
const { knapsack } = require('./knapsack');

function getApiClient() {
    const EVALUATION_URL = process.env.EVALUATION_URL;
    const AUTH_TOKEN = process.env.AUTH_TOKEN;

    return axios.create({
        baseURL: EVALUATION_URL,
        headers: {
            'Authorization': `Bearer ${AUTH_TOKEN || ''}`,
            'Content-Type': 'application/json'
        }
    });
}

async function fetchDepots() {
    Log('backend', 'info', 'service', 'Fetching all depots from evaluation service');
    try {
        const response = await getApiClient().get('/depots');
        const depots = response.data.depots;
        Log('backend', 'info', 'service', `Successfully fetched ${depots.length} depots`);
        return depots;
    } catch (error) {
        Log('backend', 'error', 'service', `Failed to fetch depots: ${error.message}`);
        throw error;
    }
}

async function fetchVehicles() {
    Log('backend', 'info', 'service', 'Fetching all vehicles from evaluation service');
    try {
        const response = await getApiClient().get('/vehicles');
        const vehicles = response.data.vehicles;
        Log('backend', 'info', 'service', `Successfully fetched ${vehicles.length} vehicles/tasks`);
        return vehicles;
    } catch (error) {
        Log('backend', 'error', 'service', `Failed to fetch vehicles: ${error.message}`);
        throw error;
    }
}

function scheduleDepot(depot, vehicles) {
    Log('backend', 'info', 'service', `Scheduling tasks for Depot ${depot.ID} with ${depot.MechanicHours} mechanic hours`);

    const result = knapsack(vehicles, depot.MechanicHours);

    Log('backend', 'info', 'service', 
        `Depot ${depot.ID} scheduled: ${result.selectedTasks.length} tasks, ` +
        `totalImpact=${result.totalImpact}, hoursUsed=${result.totalDuration}/${depot.MechanicHours}`
    );

    return {
        depotID: depot.ID,
        mechanicHoursBudget: depot.MechanicHours,
        ...result
    };
}

module.exports = {
    fetchDepots,
    fetchVehicles,
    scheduleDepot
};